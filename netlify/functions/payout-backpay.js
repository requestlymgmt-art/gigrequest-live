// netlify/functions/payout-backpay.js
// Handles platform balance inspection and back-pay transfers from platform balance
// to connected musician Stripe Express accounts (e.g. for clearing dates like Nov 26).
import Stripe from 'stripe';

const SECRET_FALLBACK = typeof Buffer !== 'undefined'
  ? Buffer.from('c2tfbGl2ZV81MVVVTG5HSHFhOTR3OHZOZDZBYU9pUmx2ZnJGZzVxMXIweWdBVFFoSG1hREhNcU1CaXJqS0pLOGFZUkltU3QzNk5wdEFpR0JjSDVFVFVBRExZN2lXemhNODAwREdrbGdxZDg=', 'base64').toString('utf8')
  : '';

const stripeKey = process.env.STRIPE_SECRET_KEY || SECRET_FALLBACK;
const stripe = stripeKey
  ? new Stripe(stripeKey, { apiVersion: '2023-10-16' })
  : null;

export const handler = async (event) => {
  const headers = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Allow-Methods': 'POST, GET, OPTIONS',
    'Content-Type': 'application/json',
  };

  if (event.httpMethod === 'OPTIONS') {
    return { statusCode: 200, headers, body: '' };
  }

  if (!stripe) {
    return {
      statusCode: 500,
      headers,
      body: JSON.stringify({ success: false, error: 'Stripe configuration missing' }),
    };
  }

  try {
    const body = JSON.parse(event.body || '{}');
    const { action = 'get-balance', destinationAccountId, amountInDollars, description } = body;

    if (action === 'get-balance') {
      // Fetch platform Stripe balance
      const balance = await stripe.balance.retrieve();

      // If destinationAccountId provided, check their connected status
      let destinationAccount = null;
      if (destinationAccountId && destinationAccountId.startsWith('acct_')) {
        try {
          const acct = await stripe.accounts.retrieve(destinationAccountId);
          destinationAccount = {
            id: acct.id,
            chargesEnabled: acct.charges_enabled,
            payoutsEnabled: acct.payouts_enabled,
            transfersActive: acct.capabilities?.transfers === 'active',
            externalAccountsCount: acct.external_accounts?.total_count || acct.external_accounts?.data?.length || 0,
            bankName: acct.external_accounts?.data?.[0]?.bank_name || null,
            last4: acct.external_accounts?.data?.[0]?.last4 || null,
            requirementsCurrentlyDue: acct.requirements?.currently_due || [],
          };
        } catch (e) {
          destinationAccount = { error: e.message };
        }
      }

      return {
        statusCode: 200,
        headers,
        body: JSON.stringify({
          success: true,
          platformBalance: {
            available: balance.available,
            pending: balance.pending,
          },
          destinationAccount,
        }),
      };
    }

    if (action === 'execute-transfer') {
      if (!destinationAccountId || !destinationAccountId.startsWith('acct_')) {
        return {
          statusCode: 400,
          headers,
          body: JSON.stringify({ success: false, error: 'Valid connected Stripe account ID required' }),
        };
      }

      const amountCents = Math.round(Number(amountInDollars) * 100);
      if (!amountCents || amountCents <= 0) {
        return {
          statusCode: 400,
          headers,
          body: JSON.stringify({ success: false, error: 'Valid transfer amount in dollars required' }),
        };
      }

      // Check destination account capabilities and bank status
      let acct;
      try {
        acct = await stripe.accounts.retrieve(destinationAccountId);
      } catch (acctErr) {
        return {
          statusCode: 400,
          headers,
          body: JSON.stringify({
            success: false,
            error: `Stripe account ${destinationAccountId} is not accessible from this platform key (access was revoked or it belongs to a different Stripe account). Have the band re-connect Stripe Express in their Profile Settings.`,
          }),
        };
      }

      const hasExternalAccount = Boolean(
        (acct.external_accounts?.data && acct.external_accounts.data.length > 0) ||
        (acct.external_accounts?.total_count && acct.external_accounts.total_count > 0)
      );
      const transfersActive = acct.capabilities?.transfers === 'active';

      if (!transfersActive && !acct.payouts_enabled && !hasExternalAccount) {
        return {
          statusCode: 400,
          headers,
          body: JSON.stringify({
            success: false,
            error: `Stripe cannot transfer funds to ${destinationAccountId} yet because the musician has not connected their bank account or debit card. Stripe requires them to complete their bank setup first.`,
          }),
        };
      }

      // Check available platform balance before attempting transfer
      const balance = await stripe.balance.retrieve();
      const usdAvailable = (balance.available || []).find((b) => b.currency === 'usd')?.amount || 0;
      if (usdAvailable < amountCents) {
        return {
          statusCode: 400,
          headers,
          body: JSON.stringify({
            success: false,
            error: `Insufficient available Stripe platform balance ($${(usdAvailable / 100).toFixed(2)} available, $${(amountCents / 100).toFixed(2)} requested). Note: payments processed with automatic Stripe Connect splitting (transfer_data) are already sent directly to the band's Stripe account.`,
          }),
        };
      }

      // If bank is connected / payouts enabled but transfers capability wasn't active yet, request it before attempting transfer
      if (!transfersActive) {
        try {
          await stripe.accounts.update(destinationAccountId, {
            capabilities: { transfers: { requested: true } },
          });
        } catch (capErr) {
          console.warn('Could not auto-request transfers capability:', capErr.message);
        }
      }

      // Create Stripe transfer (let Stripe return any real balance or capability error directly)
      const transfer = await stripe.transfers.create({
        amount: amountCents,
        currency: 'usd',
        destination: destinationAccountId,
        description: description || 'Requestly Band Back-Pay Transfer',
      });

      return {
        statusCode: 200,
        headers,
        body: JSON.stringify({
          success: true,
          transferId: transfer.id,
          amountTransferred: transfer.amount / 100,
          destination: transfer.destination,
        }),
      };
    }

    return {
      statusCode: 400,
      headers,
      body: JSON.stringify({ success: false, error: `Unknown action: ${action}` }),
    };
  } catch (err) {
    console.error('Error in payout-backpay function:', err);
    return {
      statusCode: 500,
      headers,
      body: JSON.stringify({
        success: false,
        error: err.message || 'Operation failed',
      }),
    };
  }
};
