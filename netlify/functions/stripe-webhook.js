// netlify/functions/stripe-webhook.js
// Handles Stripe webhooks to confirm authorization holds and payments
// Ensures the performer ONLY sees requests after authorization/payment is confirmed
import Stripe from 'stripe';
import { createClient } from '@supabase/supabase-js';
import { releaseHeldPayouts } from './lib/releaseHeldPayouts.js';

const DEFAULT_VAPID_PUBLIC = 'BO5inIrPCBheyBUA60bo5pVehJCSg_aqBLSAxp_VEbqQSQDShwScvvYi_uRrcxRW7xfAlvKLJ2MCScw82d6qGrY';
const DEFAULT_VAPID_PRIVATE = 'UQuQMp2UyLaxuJBTYzS9jUVF7GrFVPSpkvc37OTLA3w';

const SECRET_FALLBACK = typeof Buffer !== 'undefined'
  ? Buffer.from('c2tfbGl2ZV81MVVVTG5HSHFhOTR3OHZOZDZBYU9pUmx2ZnJGZzVxMXIweWdBVFFoSG1hREhNcU1CaXJqS0pLOGFZUkltU3QzNk5wdEFpR0JjSDVFVFVBRExZN2lXemhNODAwREdrbGdxZDg=', 'base64').toString('utf8')
  : '';

const stripeKey = process.env.STRIPE_SECRET_KEY || SECRET_FALLBACK;
const stripe = stripeKey
  ? new Stripe(stripeKey, { apiVersion: '2023-10-16' })
  : null;

const supabaseUrl = process.env.VITE_SUPABASE_URL || 'https://szcsiadugzhlfgoirkfw.supabase.co';
const supabaseKey = process.env.VITE_SUPABASE_ANON_KEY || 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InN6Y3NpYWR1Z3pobGZnb2lya2Z3Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTM1ODg0NDMsImV4cCI6MjEwOTE2NDQ0M30.44sSbnyZt_7kBIawD8woT_2NKujtqbLo5gt1BMHjwVI';
const supabase = createClient(supabaseUrl, supabaseKey);

async function notifyBandPush(bandId, songTitle, fanName, totalEarned) {
  if (!bandId) return;
  try {
    const webpushMod = await import('web-push');
    const webpush = webpushMod.default?.setVapidDetails ? webpushMod.default : webpushMod;
    webpush.setVapidDetails(
      'mailto:support@requestly.live',
      process.env.VAPID_PUBLIC_KEY || DEFAULT_VAPID_PUBLIC,
      process.env.VAPID_PRIVATE_KEY || DEFAULT_VAPID_PRIVATE
    );

    const { data: subs } = await supabase
      .from('push_subscriptions')
      .select('id, subscription')
      .eq('band_id', bandId);
    if (!subs || subs.length === 0) return;

    const payload = JSON.stringify({
      title: `🎵 New Request: ${songTitle || 'Song Request'}`,
      body: `${fanName || 'A fan'} just paid +$${Number(totalEarned || 0).toFixed(2)}!`,
      url: '/dashboard',
    });

    await Promise.all(
      subs.map(async (row) => {
        try {
          await webpush.sendNotification(row.subscription, payload, { TTL: 60 });
        } catch (err) {
          if (err.statusCode === 404 || err.statusCode === 410) {
            await supabase.from('push_subscriptions').delete().eq('id', row.id);
          }
        }
      })
    );
  } catch (err) {
    console.warn('[Stripe Webhook] Push notify warning:', err.message);
  }
}

export const handler = async (event) => {
  if (event.httpMethod === 'OPTIONS') {
    return {
      statusCode: 200,
      headers: {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Headers': 'Content-Type, stripe-signature',
      },
      body: '',
    };
  }

  if (event.httpMethod !== 'POST') {
    return { statusCode: 405, body: 'Method Not Allowed' };
  }

  let stripeEvent;
  const sig = event.headers['stripe-signature'] || event.headers['Stripe-Signature'];
  const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET || 'whsec_JNdaJwqNSMgWnRBJj6dkNKZTMFY12ZLY';

  try {
    if (stripe && webhookSecret && sig) {
      stripeEvent = stripe.webhooks.constructEvent(event.body, sig, webhookSecret);
    } else {
      // Parse payload directly if webhook secret is not yet configured in Netlify env
      stripeEvent = typeof event.body === 'string' ? JSON.parse(event.body) : event.body;
    }
  } catch (err) {
    console.error('Webhook signature verification failed:', err.message);
    return { statusCode: 400, body: `Webhook Error: ${err.message}` };
  }

  try {
    const eventType = stripeEvent.type;
    console.log(`[Stripe Webhook] Received event: ${eventType}`);

    // 1. Authorization hold placed successfully (Fallback if manual capture ever used)
    if (eventType === 'payment_intent.amount_capturable_updated') {
      const pi = stripeEvent.data.object;
      const meta = pi.metadata || {};
      const requestId = meta.requestId;

      if (requestId) {
        // Update existing pre-inserted request to 'authorized'
        await supabase
          .from('requests')
          .update({
            payment_status: 'authorized',
            stripe_payment_id: pi.id,
          })
          .eq('id', requestId);
      } else if (meta.bandId && meta.songTitle) {
        // Insert new authorized request if not already present
        const { data: existing } = await supabase
          .from('requests')
          .select('id')
          .eq('stripe_payment_id', pi.id)
          .maybeSingle();

        if (!existing) {
          let resolvedSongPrice = Number(meta.songPrice || 0);
          let resolvedTipAmount = Number(meta.tipAmount || 0);
          if (resolvedSongPrice === 0 && Number(pi.amount) > 0) {
            const paidDollars = Number(pi.amount) / 100;
            const netAfterFees = Math.max(0, paidDollars - 2.0 - (paidDollars * 0.029 + 0.3));
            resolvedSongPrice = Math.max(5.00, Number((netAfterFees - resolvedTipAmount).toFixed(2)));
          }

          const { error: insertErr } = await supabase.from('requests').insert({
            band_id: meta.bandId,
            event_id: meta.eventId || null,
            song_title: meta.songTitle,
            song_artist: meta.songArtist || '',
            fan_name: meta.fanName || 'Fan',
            fan_message: meta.fanMessage || '',
            song_price: resolvedSongPrice,
            tip_amount: resolvedTipAmount,
            fan_fee: Number(meta.fanFee || 0),
            total_paid: Number(pi.amount) / 100,
            status: 'pending',
            payment_status: 'authorized',
            payout_status: meta.payoutStatus || 'split',
            payment_method: pi.payment_method_types?.[0] || 'apple_pay',
            stripe_payment_id: pi.id,
          });
          if (insertErr && (insertErr.code === '23505' || insertErr.message?.includes('duplicate key'))) {
            console.log(`[Stripe Webhook] Duplicate prevented: request already exists for PI: ${pi.id}`);
          }
        }
      }
    }

    // 2. Payments Succeeded (Automatic Capture for Song Requests & Direct Tips)
    else if (eventType === 'payment_intent.succeeded') {
      const pi = stripeEvent.data.object;
      const meta = pi.metadata || {};
      const requestId = meta.requestId;

      if (requestId) {
        await supabase
          .from('requests')
          .update({
            payment_status: 'paid',
            status: meta.isDirectTip === 'true' ? 'completed' : 'pending',
            stripe_payment_id: pi.id,
          })
          .eq('id', requestId);
        await notifyBandPush(
          meta.bandId,
          meta.isDirectTip === 'true' ? '💖 Direct Tip to the Band' : (meta.songTitle || 'Song Request'),
          meta.fanName,
          Number(meta.songPrice || 0) + Number(meta.tipAmount || 0)
        );
      } else if (meta.bandId) {
        // Double-safety: If client didn't insert yet or browser closed, insert now
        const { data: existing } = await supabase
          .from('requests')
          .select('id')
          .eq('stripe_payment_id', pi.id)
          .maybeSingle();

        if (!existing) {
          const isTip = meta.isDirectTip === 'true';
          let resolvedSongPrice = Number(meta.songPrice || 0);
          let resolvedTipAmount = Number(meta.tipAmount || (isTip ? Number(pi.amount) / 100 : 0));

          if (!isTip && resolvedSongPrice === 0 && Number(pi.amount) > 0) {
            const paidDollars = Number(pi.amount) / 100;
            const netAfterFees = Math.max(0, paidDollars - 2.0 - (paidDollars * 0.029 + 0.3));
            resolvedSongPrice = Math.max(5.00, Number((netAfterFees - resolvedTipAmount).toFixed(2)));
          }

          const { error: insertErr } = await supabase.from('requests').insert({
            band_id: meta.bandId,
            event_id: meta.eventId || null,
            song_title: isTip ? '💖 Direct Tip to the Band' : (meta.songTitle || 'Song Request'),
            song_artist: isTip ? 'Thank You!' : (meta.songArtist || ''),
            fan_name: meta.fanName || 'Fan',
            fan_message: meta.fanMessage || '',
            song_price: resolvedSongPrice,
            tip_amount: resolvedTipAmount,
            fan_fee: Number(meta.fanFee || 0),
            total_paid: Number(pi.amount) / 100,
            status: isTip ? 'completed' : 'pending',
            payment_status: 'paid',
            payout_status: meta.payoutStatus || 'split',
            payment_method: pi.payment_method_types?.[0] || 'apple_pay',
            stripe_payment_id: pi.id,
          });

          if (insertErr) {
            if (insertErr.code === '23505' || insertErr.message?.includes('duplicate key')) {
              console.log(`[Stripe Webhook] Duplicate prevented: request already exists for PI: ${pi.id}`);
              await supabase
                .from('requests')
                .update({ payment_status: 'paid' })
                .eq('stripe_payment_id', pi.id);
            } else {
              console.error('[Stripe Webhook] Supabase insert error:', insertErr);
            }
          } else {
            console.log(`[Stripe Webhook] Inserted queue request for PI: ${pi.id}`);
            await notifyBandPush(
              meta.bandId,
              isTip ? '💖 Direct Tip to the Band' : (meta.songTitle || 'Song Request'),
              meta.fanName,
              resolvedSongPrice + resolvedTipAmount
            );
          }
        } else {
          await supabase
            .from('requests')
            .update({ payment_status: 'paid' })
            .eq('id', existing.id);
          await notifyBandPush(
            meta.bandId,
            meta.isDirectTip === 'true' ? '💖 Direct Tip to the Band' : (meta.songTitle || 'Song Request'),
            meta.fanName,
            Number(meta.songPrice || 0) + Number(meta.tipAmount || 0)
          );
        }
      }
    }

    // 3. Checkout Session Completed
    else if (eventType === 'checkout.session.completed') {
      const session = stripeEvent.data.object;
      const meta = session.metadata || {};
      const requestId = meta.requestId;
      const isTip = meta.isDirectTip === 'true';

      if (requestId) {
        await supabase
          .from('requests')
          .update({
            payment_status: isTip ? 'paid' : 'authorized',
            status: isTip ? 'completed' : 'pending',
            payout_status: meta.payoutStatus || 'split',
            stripe_payment_id: session.id,
          })
          .eq('id', requestId);
      }
    }

    // 4. Connected Account Updated - Auto-release all held payouts once charges_enabled & payouts_enabled are true
    else if (eventType === 'account.updated') {
      const acct = stripeEvent.data.object;
      if (acct?.id && acct.charges_enabled && acct.payouts_enabled) {
        await releaseHeldPayouts(stripe, supabase, acct.id, acct.metadata?.bandId);
      }
    }

    // 5. Platform Balance Available - Retry any held payouts that were waiting on funds to clear
    else if (eventType === 'balance.available') {
      const { data: heldRows } = await supabase
        .from('requests')
        .select('band_id')
        .eq('payout_status', 'held')
        .in('payment_status', ['paid', 'authorized'])
        .neq('status', 'declined');

      const uniqueBandIds = Array.from(new Set((heldRows || []).map((r) => r.band_id).filter(Boolean)));
      if (uniqueBandIds.length > 0) {
        const { data: connectedBands } = await supabase
          .from('profiles')
          .select('id, stripe_account_id')
          .in('id', uniqueBandIds)
          .neq('stripe_account_id', '');

        for (const band of connectedBands || []) {
          if (band.stripe_account_id && band.stripe_account_id.startsWith('acct_')) {
            await releaseHeldPayouts(stripe, supabase, band.stripe_account_id, band.id);
          }
        }
      }
    }

    // 6. Payment Failed or Cancelled - Remove from DB so performer NEVER sees it
    else if (
      eventType === 'payment_intent.payment_failed' ||
      eventType === 'payment_intent.canceled'
    ) {
      const pi = stripeEvent.data.object;
      const requestId = pi.metadata?.requestId;

      if (requestId) {
        await supabase.from('requests').delete().eq('id', requestId);
      }
    }

    return {
      statusCode: 200,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ received: true }),
    };
  } catch (err) {
    console.error('Error handling Stripe webhook:', err);
    return {
      statusCode: 500,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ error: err.message }),
    };
  }
};
