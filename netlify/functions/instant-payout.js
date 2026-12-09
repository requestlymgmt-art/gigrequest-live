// netlify/functions/instant-payout.js
// Handles Stripe Express Instant Payout status, fee-deducted instant payouts (band pays Express fee, not Requestly),
// and Stripe Express Dashboard login links for adding an instant-eligible debit card.
import Stripe from 'stripe';

const SECRET_FALLBACK = typeof Buffer !== 'undefined'
  ? Buffer.from('c2tfbGl2ZV81MVVVTG5HSHFhOTR3OHZOZDZBYU9pUmx2ZnJGZzVxMXIweWdBVFFoSG1hREhNcU1CaXJqS0pLOGFZUkltU3QzNk5wdEFpR0JjSDVFVFVBRExZN2lXemhNODAwREdrbGdxZDg=', 'base64').toString('utf8')
  : '';

const stripeKey = process.env.STRIPE_SECRET_KEY || SECRET_FALLBACK;
const stripe = stripeKey
  ? new Stripe(stripeKey, { apiVersion: '2023-10-16' })
  : null;

const MIN_INSTANT_PAYOUT_CENTS = 100; // $1.00 minimum
const EXPRESS_INSTANT_FEE_RATE = 0.015; // 1.5% US Stripe Express Instant Payout fee
const EXPRESS_INSTANT_FEE_MIN_CENTS = 50; // $0.50 minimum fee

function formatExternalAccountLabel(ext) {
  if (!ext) return null;
  if (ext.object === 'card') {
    return `${ext.brand || 'Debit Card'} •••• ${ext.last4 || '****'}`;
  }
  return `${ext.bank_name || 'Bank Account'} •••• ${ext.last4 || '****'}`;
}

function findInstantDestination(externalAccounts = []) {
  const instantEligible = externalAccounts.filter(
    (ext) => Array.isArray(ext.available_payout_methods) && ext.available_payout_methods.includes('instant')
  );
  if (instantEligible.length === 0) return null;
  // Prefer debit card if present, otherwise first instant-capable bank account
  return instantEligible.find((ext) => ext.object === 'card') || instantEligible[0];
}

function computeInstantFeeCents(grossCents) {
  if (!grossCents || grossCents < MIN_INSTANT_PAYOUT_CENTS) return 0;
  return Math.max(EXPRESS_INSTANT_FEE_MIN_CENTS, Math.round(grossCents * EXPRESS_INSTANT_FEE_RATE));
}

function getUsdBalanceCents(entries = []) {
  const usd = entries.find((b) => (b.currency || '').toLowerCase() === 'usd');
  return usd ? usd.amount || 0 : 0;
}

function getNetAvailableCents(instantEntry, destinationId) {
  if (!instantEntry || !Array.isArray(instantEntry.net_available)) return null;
  const match = destinationId
    ? instantEntry.net_available.find((n) => n.destination === destinationId)
    : instantEntry.net_available[0];
  return match && typeof match.amount === 'number' ? match.amount : null;
}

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

  if (!stripe) {
    return {
      statusCode: 500,
      headers,
      body: JSON.stringify({ success: false, error: 'Stripe configuration missing' }),
    };
  }

  try {
    const body = JSON.parse(event.body || '{}');
    const { action = 'get-status', accountId } = body;

    if (!accountId || !accountId.startsWith('acct_') || accountId.startsWith('acct_test_')) {
      return {
        statusCode: 400,
        headers,
        body: JSON.stringify({ success: false, error: 'Valid live Stripe Express account ID required' }),
      };
    }

    if (action === 'create-express-login') {
      const loginLink = await stripe.accounts.createLoginLink(accountId);
      return {
        statusCode: 200,
        headers,
        body: JSON.stringify({ success: true, url: loginLink.url }),
      };
    }

    const [account, balance] = await Promise.all([
      stripe.accounts.retrieve(accountId),
      stripe.balance.retrieve({ stripeAccount: accountId }),
    ]);

    const externalAccounts = account.external_accounts?.data || [];
    const instantDest = findInstantDestination(externalAccounts);
    const defaultDest = externalAccounts.find((e) => e.default_for_currency) || externalAccounts[0] || null;

    const instantEntry = (balance.instant_available || []).find(
      (b) => (b.currency || '').toLowerCase() === 'usd'
    );
    const grossInstantCents = instantEntry ? instantEntry.amount || 0 : 0;
    const availableCents = getUsdBalanceCents(balance.available || []);
    const pendingCents = getUsdBalanceCents(balance.pending || []);

    const stripeNetCents = getNetAvailableCents(instantEntry, instantDest?.id);
    const platformAlreadyDeductsFee =
      stripeNetCents !== null && stripeNetCents > 0 && stripeNetCents < grossInstantCents;

    const estimatedFeeCents = platformAlreadyDeductsFee
      ? grossInstantCents - stripeNetCents
      : computeInstantFeeCents(grossInstantCents);
    const netPayoutCents = Math.max(0, grossInstantCents - estimatedFeeCents);

    if (action === 'get-status') {
      return {
        statusCode: 200,
        headers,
        body: JSON.stringify({
          success: true,
          accountId: account.id,
          payoutsEnabled: Boolean(account.payouts_enabled),
          chargesEnabled: Boolean(account.charges_enabled),
          instantAvailableCents: grossInstantCents,
          availableCents,
          pendingCents,
          estimatedFeeCents,
          netPayoutCents,
          platformAlreadyDeductsFee,
          hasInstantDestination: Boolean(instantDest),
          instantDestinationLabel: formatExternalAccountLabel(instantDest),
          defaultBankLabel: formatExternalAccountLabel(defaultDest),
        }),
      };
    }

    if (action === 'create-instant-payout') {
      if (!account.payouts_enabled) {
        return {
          statusCode: 400,
          headers,
          body: JSON.stringify({
            success: false,
            error: 'Stripe payouts are not enabled on this account yet. Finish verification in Stripe Express first.',
          }),
        };
      }

      if (!instantDest) {
        return {
          statusCode: 400,
          headers,
          body: JSON.stringify({
            success: false,
            needsDebitCard: true,
            error: 'No instant-payout-eligible debit card or bank account is linked yet. Add a debit card in Stripe Express to receive Instant Payouts.',
          }),
        };
      }

      if (grossInstantCents < MIN_INSTANT_PAYOUT_CENTS) {
        return {
          statusCode: 400,
          headers,
          body: JSON.stringify({
            success: false,
            error:
              pendingCents > 0
                ? 'Your recent earnings are still clearing in Stripe before they become eligible for Instant Payout.'
                : 'At least $1.00 in instant-available balance is required for an Instant Payout.',
          }),
        };
      }

      let payoutCents = netPayoutCents;
      let feeCents = estimatedFeeCents;
      const reversedTransfers = [];

      // If Stripe Dashboard Platform Pricing is NOT already withholding the Express fee from net_available,
      // recover the Express Instant Payout fee from the band's connected balance back to Requestly's platform
      // via transfer reversal(s) so Requestly never pays the fee out of pocket.
      if (!platformAlreadyDeductsFee && feeCents > 0) {
        const transfers = await stripe.transfers.list({
          destination: accountId,
          limit: 25,
        });

        let remainingFee = feeCents;
        for (const tr of transfers.data || []) {
          if (remainingFee <= 0) break;
          if ((tr.currency || '').toLowerCase() !== 'usd') continue;
          const reversible = Math.max(0, (tr.amount || 0) - (tr.amount_reversed || 0));
          if (reversible <= 0) continue;

          const reverseAmount = Math.min(reversible, remainingFee);
          const reversal = await stripe.transfers.createReversal(tr.id, {
            amount: reverseAmount,
            description: 'Stripe Express Instant Payout fee covered by band earnings',
          });
          reversedTransfers.push({ transferId: tr.id, reversalId: reversal.id, amount: reverseAmount });
          remainingFee -= reverseAmount;
        }

        if (remainingFee > 0) {
          // Roll back partial reversals if full fee couldn't be recovered so band is never shortchanged
          for (const rev of reversedTransfers) {
            try {
              await stripe.transfers.create({
                amount: rev.amount,
                currency: 'usd',
                destination: accountId,
                description: 'Rollback partial instant payout fee deduction',
              });
            } catch (rbErr) {
              console.error('Rollback transfer failed:', rbErr.message);
            }
          }
          return {
            statusCode: 400,
            headers,
            body: JSON.stringify({
              success: false,
              error: 'Unable to deduct the Stripe Express fee from recent transfers. Please use standard 2-day bank deposit or try again after funds settle.',
            }),
          };
        }

        payoutCents = grossInstantCents - feeCents;
      }

      try {
        const payout = await stripe.payouts.create(
          {
            amount: payoutCents,
            currency: 'usd',
            method: 'instant',
            destination: instantDest.id,
            description: 'Requestly Instant Payout (Express fee deducted from band earnings)',
          },
          { stripeAccount: accountId }
        );

        return {
          statusCode: 200,
          headers,
          body: JSON.stringify({
            success: true,
            payoutId: payout.id,
            grossCents: grossInstantCents,
            feeCents,
            netPayoutCents: payoutCents,
            arrivalDate: payout.arrival_date,
            destinationLabel: formatExternalAccountLabel(instantDest),
          }),
        };
      } catch (payoutErr) {
        // If Stripe rejects the instant payout after we reversed the fee, refund the reversed fee back to the band
        for (const rev of reversedTransfers) {
          try {
            await stripe.transfers.create({
              amount: rev.amount,
              currency: 'usd',
              destination: accountId,
              description: 'Refund Express Instant Payout fee after failed payout attempt',
            });
          } catch (refundErr) {
            console.error('Failed to refund fee reversal after payout error:', refundErr.message);
          }
        }

        const isUnsupported =
          payoutErr.code === 'instant_payouts_unsupported' ||
          /instant/i.test(payoutErr.message || '');

        return {
          statusCode: 400,
          headers,
          body: JSON.stringify({
            success: false,
            needsDebitCard: isUnsupported,
            error: payoutErr.message || 'Instant payout could not be completed.',
          }),
        };
      }
    }

    return {
      statusCode: 400,
      headers,
      body: JSON.stringify({ success: false, error: `Unknown action: ${action}` }),
    };
  } catch (err) {
    console.error('Instant payout error:', err);
    return {
      statusCode: 500,
      headers,
      body: JSON.stringify({ success: false, error: err.message || 'Instant payout request failed' }),
    };
  }
};
