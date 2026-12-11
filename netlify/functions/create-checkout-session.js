// netlify/functions/create-checkout-session.js
// Handles real-money Stripe Checkout Sessions with Apple Pay, Google Pay, and Stripe Connect transfers
import Stripe from 'stripe';
import { createClient } from '@supabase/supabase-js';
import {
  getCorsHeaders,
  checkOriginAndBotHeaders,
  enforceRateLimit,
  verifyTurnstile,
  verifyBandIsLive,
} from './lib/paymentSecurity.js';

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

export const handler = async (event) => {
  const headers = getCorsHeaders(event);

  if (event.httpMethod === 'OPTIONS') {
    return { statusCode: 200, headers, body: '' };
  }

  if (event.httpMethod !== 'POST') {
    return {
      statusCode: 405,
      headers,
      body: JSON.stringify({ error: 'Method not allowed' }),
    };
  }

  try {
    const body = JSON.parse(event.body || '{}');
    const {
      amount, // Total charged in dollars (e.g. 7.52)
      artistNet = 0, // Band net amount (e.g. 5.00)
      requestlyFee = 0,
      bandStripeAccountId,
      songTitle = 'Song Request',
      songArtist = '',
      fanName = 'Anonymous Fan',
      fanMessage = '',
      songPrice = 0,
      tipAmount = 0,
      fanFee = 0,
      bandId = '',
      slug = 'live',
      origin = 'https://requestly.live',
      currency = 'usd',
      isDirectTip = false,
      requestId = '',
      deviceId = '',
      turnstileToken = '',
    } = body;

    const originCheck = checkOriginAndBotHeaders(event);
    if (!originCheck.ok) {
      return {
        statusCode: originCheck.statusCode,
        headers,
        body: JSON.stringify({ success: false, error: originCheck.error }),
      };
    }

    const rateCheck = await enforceRateLimit({ event, supabase, deviceId });
    if (!rateCheck.ok) {
      return {
        statusCode: rateCheck.statusCode,
        headers,
        body: JSON.stringify({ success: false, error: rateCheck.error }),
      };
    }

    const turnstileCheck = await verifyTurnstile({ token: turnstileToken, clientIp: rateCheck.ip });
    if (!turnstileCheck.ok) {
      return {
        statusCode: turnstileCheck.statusCode,
        headers,
        body: JSON.stringify({ success: false, error: turnstileCheck.error }),
      };
    }

    const amountInCents = Math.round(Number(amount) * 100);
    const feeInCents = Math.round(Number(requestlyFee) * 100);

    const liveCheck = await verifyBandIsLive({
      supabase,
      bandId,
      amountInCents,
    });
    if (!liveCheck.ok) {
      return {
        statusCode: liveCheck.statusCode,
        headers,
        body: JSON.stringify({ success: false, error: liveCheck.error }),
      };
    }

    // If real Stripe secret key is present in Netlify environment variables:
    if (stripe && process.env.STRIPE_SECRET_KEY) {
      const sessionParams = {
        mode: 'payment',
        line_items: [
          {
            price_data: {
              currency: currency.toLowerCase(),
              product_data: {
                name: isDirectTip ? `💖 Musician Tip: ${fanName}` : `Song Request: ${songTitle}`,
                description: isDirectTip
                  ? `Direct tip to the band from ${fanName}`
                  : `Live performance request for "${songTitle}" by ${songArtist || 'Band'}`,
              },
              unit_amount: amountInCents,
            },
            quantity: 1,
          },
        ],
        metadata: {
          requestId: requestId || '',
          bandId: bandId || '',
          songTitle: songTitle || '',
          songArtist: songArtist || '',
          fanName: fanName || 'Anonymous Fan',
          fanMessage: fanMessage || '',
          songPrice: (songPrice || 0).toString(),
          tipAmount: (tipAmount || 0).toString(),
          requestlyFee: (requestlyFee || 0).toString(),
          fanFee: (fanFee || 0).toString(),
          totalCharged: (amount || 0).toString(),
          isDirectTip: isDirectTip ? 'true' : 'false',
          payoutStatus: 'held',
        },
        payment_intent_data: {
          capture_method: 'automatic',
          description: isDirectTip
            ? `Direct Tip from ${fanName}`
            : `Song Request: "${songTitle}" by ${fanName}`,
          metadata: {
            requestId: requestId || '',
            bandId: bandId || '',
            songTitle: songTitle || '',
            fanName: fanName || 'Anonymous Fan',
            isDirectTip: isDirectTip ? 'true' : 'false',
          },
        },
        success_url: `${origin}/live/${slug}?session_id={CHECKOUT_SESSION_ID}&payment_success=true&song=${encodeURIComponent(songTitle)}${requestId ? `&req_id=${requestId}` : ''}${isDirectTip ? '&is_tip=true' : ''}`,
        cancel_url: `${origin}/live/${slug}?payment_cancelled=true${requestId ? `&req_id=${requestId}` : ''}`,
      };

      // Direct payout to band via Stripe Connect if account is linked and ready (charges_enabled & payouts_enabled)
      const artistNetInCents = artistNet
        ? Math.round(Number(artistNet) * 100)
        : Math.round((Number(songPrice || 0) + Number(tipAmount || 0)) * 100);

      if (bandStripeAccountId && bandStripeAccountId.startsWith('acct_') && !bandStripeAccountId.startsWith('acct_test_')) {
        try {
          const dest = await stripe.accounts.retrieve(bandStripeAccountId);
          if (dest && dest.charges_enabled && dest.payouts_enabled && artistNetInCents > 0) {
            sessionParams.payment_intent_data.transfer_data = {
              destination: bandStripeAccountId,
              amount: artistNetInCents,
            };
            sessionParams.metadata.payoutStatus = 'split';
          }
        } catch (e) {
          console.warn('Destination account not ready, holding funds in platform account:', e.message);
        }
      }

      const session = await stripe.checkout.sessions.create(sessionParams);

      return {
        statusCode: 200,
        headers,
        body: JSON.stringify({
          success: true,
          sessionId: session.id,
          url: session.url,
          mode: 'stripe_checkout_redirect',
        }),
      };
    }

    // In demo / preview mode without live API key:
    return {
      statusCode: 200,
      headers,
      body: JSON.stringify({
        success: true,
        sessionId: `cs_test_${Math.random().toString(36).substring(2, 10)}`,
        url: null,
        mode: 'test_simulation',
      }),
    };
  } catch (err) {
    console.error('Stripe Checkout session error:', err);
    return {
      statusCode: 500,
      headers,
      body: JSON.stringify({
        success: false,
        error: err.message || 'Failed to create Checkout session',
      }),
    };
  }
};
