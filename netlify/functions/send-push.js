// netlify/functions/send-push.js
// Sends Web Push notifications to a band's subscribed devices even when the phone is locked or in another app.
import { createClient } from '@supabase/supabase-js';

const DEFAULT_VAPID_PUBLIC = 'BO5inIrPCBheyBUA60bo5pVehJCSg_aqBLSAxp_VEbqQSQDShwScvvYi_uRrcxRW7xfAlvKLJ2MCScw82d6qGrY';
const DEFAULT_VAPID_PRIVATE = 'UQuQMp2UyLaxuJBTYzS9jUVF7GrFVPSpkvc37OTLA3w';

const vapidPublicKey = process.env.VAPID_PUBLIC_KEY || DEFAULT_VAPID_PUBLIC;
const vapidPrivateKey = process.env.VAPID_PRIVATE_KEY || DEFAULT_VAPID_PRIVATE;

const supabaseUrl = process.env.VITE_SUPABASE_URL || 'https://szcsiadugzhlfgoirkfw.supabase.co';
const supabaseKey = process.env.VITE_SUPABASE_ANON_KEY || 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InN6Y3NpYWR1Z3pobGZnb2lya2Z3Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTM1ODg0NDMsImV4cCI6MjEwOTE2NDQ0M30.44sSbnyZt_7kBIawD8woT_2NKujtqbLo5gt1BMHjwVI';
const supabase = createClient(supabaseUrl, supabaseKey);

export const handler = async (event) => {
  const headers = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Content-Type': 'application/json',
  };

  if (event.httpMethod === 'OPTIONS') {
    return { statusCode: 200, headers, body: '' };
  }

  try {
    const body = JSON.parse(event.body || '{}');
    const { bandId, title, message, url = '/dashboard', tag } = body;

    if (!bandId) {
      return {
        statusCode: 400,
        headers,
        body: JSON.stringify({ success: false, error: 'bandId is required' }),
      };
    }

    const { data: subs, error } = await supabase
      .from('push_subscriptions')
      .select('id, endpoint, subscription')
      .eq('band_id', bandId);

    if (error) {
      return {
        statusCode: 200,
        headers,
        body: JSON.stringify({ success: false, sent: 0, error: error.message }),
      };
    }

    if (!subs || subs.length === 0) {
      return {
        statusCode: 200,
        headers,
        body: JSON.stringify({ success: true, sent: 0 }),
      };
    }

    const payload = JSON.stringify({
      title: title || '🎵 New Live Song Request!',
      body: message || 'A fan just requested a song on Requestly!',
      url,
      tag: tag || `req-${Date.now()}`,
    });

    const webpushMod = await import('web-push');
    const webpush = webpushMod.default?.setVapidDetails ? webpushMod.default : webpushMod;
    webpush.setVapidDetails(
      'mailto:support@requestly.live',
      vapidPublicKey,
      vapidPrivateKey
    );

    let sent = 0;
    const expiredIds = [];
    const errors = [];

    await Promise.all(
      subs.map(async (row) => {
        try {
          await webpush.sendNotification(row.subscription, payload, {
            TTL: 86400,
            urgency: 'high',
          });
          sent += 1;
        } catch (pushErr) {
          if (pushErr.statusCode === 404 || pushErr.statusCode === 410) {
            expiredIds.push(row.id);
          } else {
            console.warn('Push send warning:', pushErr.message);
            errors.push(pushErr.body || pushErr.message || String(pushErr.statusCode || 'Push failed'));
          }
        }
      })
    );

    if (expiredIds.length > 0) {
      await supabase.from('push_subscriptions').delete().in('id', expiredIds);
    }

    return {
      statusCode: 200,
      headers,
      body: JSON.stringify({ success: true, sent, errors }),
    };
  } catch (err) {
    console.error('send-push error:', err);
    return {
      statusCode: 500,
      headers,
      body: JSON.stringify({ success: false, error: err.message }),
    };
  }
};
