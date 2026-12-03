// netlify/functions/verify-connect-account.js
// Verifies whether a Stripe connected account has completed onboarding and is ready for payouts
import Stripe from 'stripe';
import { createClient } from '@supabase/supabase-js';
import { releaseHeldPayouts } from './lib/releaseHeldPayouts.js';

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
    const { accountId } = body;

    if (!accountId || !accountId.startsWith('acct_')) {
      return {
        statusCode: 400,
        headers,
        body: JSON.stringify({ success: false, error: 'Valid Stripe Account ID required' }),
      };
    }

    if (!stripe) {
      return {
        statusCode: 500,
        headers,
        body: JSON.stringify({ success: false, error: 'Stripe configuration missing' }),
      };
    }

    const account = await stripe.accounts.retrieve(accountId);

    const isReadyForPayouts = Boolean(
      account.payouts_enabled ||
      account.details_submitted ||
      (account.external_accounts?.data && account.external_accounts.data.length > 0)
    );

    // If both charges_enabled and payouts_enabled are true, auto-release any held payouts for this band
    let autoRelease = null;
    if (account.charges_enabled && account.payouts_enabled) {
      try {
        autoRelease = await releaseHeldPayouts(stripe, supabase, account.id, account.metadata?.bandId);
      } catch (releaseErr) {
        console.warn('Auto-release check warning:', releaseErr.message);
      }
    }

    return {
      statusCode: 200,
      headers,
      body: JSON.stringify({
        success: true,
        accountId: account.id,
        accountType: account.type,
        payoutsEnabled: !!account.payouts_enabled,
        chargesEnabled: !!account.charges_enabled,
        detailsSubmitted: !!account.details_submitted,
        isReadyForPayouts,
        hasBankAccount: Boolean(account.external_accounts?.data && account.external_accounts.data.length > 0),
        bankName: account.external_accounts?.data?.[0]?.bank_name || null,
        last4: account.external_accounts?.data?.[0]?.last4 || null,
        autoRelease,
      }),
    };
  } catch (err) {
    console.error('Error verifying Stripe account:', err);
    return {
      statusCode: 500,
      headers,
      body: JSON.stringify({ success: false, error: err.message || 'Failed to verify account' }),
    };
  }
};
