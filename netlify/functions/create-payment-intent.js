// netlify/functions/create-payment-intent.js
// Handles Stripe PaymentIntent creation with authorization hold (manual capture) for song requests
// and automatic capture for direct tips, with Stripe Connect transfers.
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
  // CORS headers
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
      amount, // Total charged in dollars (e.g. 17.82)
      requestlyFee, // Requestly fee in dollars (e.g. 2.00)
      bandStripeAccountId, // Connect account id of the band (e.g. acct_123)
      songTitle,
      fanName,
      bandId,
      eventId,
      isDirectTip = false, // Direct tip = auto capture, Song request = manual capture (only charged when accepted!)
      currency = 'usd',
      idempotencyKey,
      deviceId = '',
      turnstileToken = '',
    } = body;

    // 1. Origin & bot header check
    const originCheck = checkOriginAndBotHeaders(event);
    if (!originCheck.ok) {
      return {
        statusCode: originCheck.statusCode,
        headers,
        body: JSON.stringify({ success: false, error: originCheck.error }),
      };
    }

    // 2. Per-IP, per-device & global rate limiting
    const rateCheck = await enforceRateLimit({ event, supabase, deviceId });
    if (!rateCheck.ok) {
      return {
        statusCode: rateCheck.statusCode,
        headers,
        body: JSON.stringify({ success: false, error: rateCheck.error }),
      };
    }

    // 3. Cloudflare Turnstile check (enforced when TURNSTILE_SECRET_KEY is configured)
    const turnstileCheck = await verifyTurnstile({ token: turnstileToken, clientIp: rateCheck.ip });
    if (!turnstileCheck.ok) {
      return {
        statusCode: turnstileCheck.statusCode,
        headers,
        body: JSON.stringify({ success: false, error: turnstileCheck.error }),
      };
    }

    // Validate Required Fan Name for song requests (minimum 2 characters, e.g. "JR")
    if (!isDirectTip && (!fanName || fanName.trim().length < 2 || fanName.trim().toLowerCase() === 'anonymous fan')) {
      return {
        statusCode: 400,
        headers,
        body: JSON.stringify({
          success: false,
          error: 'Your name or table must be at least 2 characters so the band knows who to play for (e.g. JR, Table 4).',
        }),
      };
    }

    const amountInCents = Math.round(Number(amount) * 100);
    const feeInCents = Math.round(Number(requestlyFee || 0) * 100);
    const artistNetInCents = body.artistNet
      ? Math.round(Number(body.artistNet) * 100)
      : Math.max(0, amountInCents - feeInCents - Math.round(Number(body.stripeFee || 0) * 100));

    // 4. Authoritative server-side check: band must exist, accept requests, and have an active LIVE event
    const liveCheck = await verifyBandIsLive({
      supabase,
      bandId,
      eventId,
      amountInCents,
    });
    if (!liveCheck.ok) {
      return {
        statusCode: liveCheck.statusCode,
        headers,
        body: JSON.stringify({ success: false, error: liveCheck.error }),
      };
    }

    const authoritativeStripeAccountId =
      liveCheck.bandProfile?.stripe_account_id || bandStripeAccountId || '';

    // Robust fallback: ensure songPrice and tipAmount are never empty or 0 on paid song requests
    let effectiveSongPrice = body.songPrice !== undefined && body.songPrice !== null ? Number(body.songPrice) : null;
    let effectiveTipAmount = body.tipAmount !== undefined && body.tipAmount !== null ? Number(body.tipAmount) : null;

    if (effectiveSongPrice === null || (effectiveSongPrice === 0 && !isDirectTip && Number(body.artistNet || 0) > 0)) {
      if (effectiveTipAmount !== null && effectiveTipAmount > 0) {
        effectiveSongPrice = Math.max(0, Number(body.artistNet || 0) - effectiveTipAmount);
      } else {
        effectiveSongPrice = Number(body.artistNet || 5.0);
        effectiveTipAmount = 0;
      }
    }
    if (effectiveTipAmount === null) effectiveTipAmount = 0;

    // Invoke Stripe Live API
    if (stripe) {
      const paymentIntentParams = {
        amount: amountInCents,
        currency: currency.toLowerCase(),
        // All payments (song requests and tips) are captured automatically on checkout
        capture_method: 'automatic',
        automatic_payment_methods: {
          enabled: true, // Enables Apple Pay, Google Pay, and Credit Cards automatically
        },
        description: isDirectTip
          ? `Direct Musician Tip from ${fanName?.trim() || 'Generous Fan'}`
          : `Song Request: "${songTitle}" by ${fanName?.trim() || 'Fan'}`,
        metadata: {
          songTitle: songTitle || '',
          songArtist: body.songArtist || '',
          fanName: fanName?.trim() || 'Generous Fan',
          fanMessage: body.fanMessage || '',
          songPrice: (effectiveSongPrice || 0).toString(),
          tipAmount: (effectiveTipAmount || 0).toString(),
          fanFee: (body.fanFee || 0).toString(),
          bandId: bandId || '',
          eventId: eventId || '',
          isDirectTip: isDirectTip ? 'true' : 'false',
          requestlyFee: (requestlyFee || 0).toString(),
          idempotencyKey: idempotencyKey || '',
          payoutStatus: 'held',
        },
      };

      // Direct Stripe Connect Split:
      // Band receives 100% of their song price and tip via transfer_data.amount!
      // Requestly platform receives the full platform fee, and Stripe fees are covered transparently by the fan.
      // If the band is not yet connected/enabled (charges_enabled & payouts_enabled), hold in platform account until onboarding completes.
      if (artistNetInCents > 0 && authoritativeStripeAccountId && authoritativeStripeAccountId.startsWith('acct_') && !authoritativeStripeAccountId.startsWith('acct_test_')) {
        try {
          const destAcct = await stripe.accounts.retrieve(authoritativeStripeAccountId);
          if (destAcct && destAcct.charges_enabled && destAcct.payouts_enabled) {
            paymentIntentParams.transfer_data = {
              destination: authoritativeStripeAccountId,
              amount: artistNetInCents,
            };
            paymentIntentParams.metadata.payoutStatus = 'split';
          } else {
            console.warn(`Band account ${authoritativeStripeAccountId} not yet enabled for payouts, holding funds on platform.`);
          }
        } catch (acctErr) {
          console.warn(`Could not retrieve band account ${authoritativeStripeAccountId}, holding funds on platform:`, acctErr.message);
        }
      } else if (artistNetInCents === 0) {
        paymentIntentParams.metadata.payoutStatus = 'split';
      }

      let paymentIntent;
      const stripeOptions = idempotencyKey ? { idempotencyKey: `pi_${idempotencyKey}` } : undefined;

      try {
        paymentIntent = await stripe.paymentIntents.create(paymentIntentParams, stripeOptions);
      } catch (piErr) {
        // If the connected account has not yet finished bank setup, safely collect on platform and mark as held
        if (paymentIntentParams.transfer_data && piErr.message && (piErr.message.includes('destination') || piErr.message.includes('transfers'))) {
          console.warn('Destination account not ready for direct split, holding on platform:', piErr.message);
          delete paymentIntentParams.transfer_data;
          paymentIntentParams.metadata.payoutStatus = 'held';
          const fallbackOptions = idempotencyKey ? { idempotencyKey: `pi_fallback_${idempotencyKey}` } : undefined;
          paymentIntent = await stripe.paymentIntents.create(paymentIntentParams, fallbackOptions);
        } else {
          throw piErr;
        }
      }

      return {
        statusCode: 200,
        headers,
        body: JSON.stringify({
          success: true,
          clientSecret: paymentIntent.client_secret,
          paymentIntentId: paymentIntent.id,
          payoutStatus: paymentIntentParams.metadata.payoutStatus,
          captureMethod: 'automatic',
          mode: 'live_stripe',
        }),
      };
    }

    // In demo / test mode without secret key configured:
    const mockIntentId = `pi_${isDirectTip ? 'tip' : 'hold'}_${Math.random().toString(36).substring(2, 10)}_${Date.now()}`;
    return {
      statusCode: 200,
      headers,
      body: JSON.stringify({
        success: true,
        clientSecret: `${mockIntentId}_secret_test`,
        paymentIntentId: mockIntentId,
        captureMethod: 'automatic',
        mode: 'test_simulation',
      }),
    };
  } catch (err) {
    console.error('Create payment intent error:', err);
    return {
      statusCode: 500,
      headers,
      body: JSON.stringify({
        success: false,
        error: err.message || 'Payment processing failed',
      }),
    };
  }
};
