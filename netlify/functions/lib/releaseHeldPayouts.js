// netlify/functions/lib/releaseHeldPayouts.js
// Automatically transfers all 'held' request earnings (100% of song_price + tip_amount)
// to a band's connected Stripe Express account once charges_enabled & payouts_enabled are true.
// Requestly keeps its platform fee ($2 flat or 10% above $20) on the platform balance.

export async function releaseHeldPayouts(stripe, supabase, stripeAccountId, bandIdHint = null) {
  if (!stripe || !supabase || !stripeAccountId || !stripeAccountId.startsWith('acct_')) {
    return { releasedCount: 0, amountTransferred: 0, skipped: 'Invalid parameters' };
  }

  const acct = await stripe.accounts.retrieve(stripeAccountId);
  if (!acct || !acct.charges_enabled || !acct.payouts_enabled) {
    return {
      releasedCount: 0,
      amountTransferred: 0,
      skipped: 'Account not yet fully enabled (requires charges_enabled and payouts_enabled)',
    };
  }

  // Find matching band profile(s) in Supabase
  const { data: matchedProfiles } = await supabase
    .from('profiles')
    .select('id, band_name')
    .eq('stripe_account_id', stripeAccountId);

  const bandIds = new Set((matchedProfiles || []).map((p) => p.id));
  if (bandIdHint) bandIds.add(bandIdHint);
  if (acct.metadata?.bandId) bandIds.add(acct.metadata.bandId);

  if (bandIds.size === 0) {
    return { releasedCount: 0, amountTransferred: 0, skipped: 'No matching band profile found' };
  }

  const bandIdList = Array.from(bandIds);

  // Ensure profile is marked stripe_connected = true
  await supabase
    .from('profiles')
    .update({ stripe_connected: true, stripe_account_id: stripeAccountId })
    .in('id', bandIdList);

  // Fetch all held paid/authorized requests for this band
  const { data: heldRequests, error: reqErr } = await supabase
    .from('requests')
    .select('id, song_price, tip_amount, status, payment_status, payout_status')
    .in('band_id', bandIdList)
    .eq('payout_status', 'held')
    .in('payment_status', ['paid', 'authorized'])
    .neq('status', 'declined');

  if (reqErr) {
    console.warn('[Auto-Release] Could not query held requests:', reqErr.message);
    return { releasedCount: 0, amountTransferred: 0, error: reqErr.message };
  }

  if (!heldRequests || heldRequests.length === 0) {
    return { releasedCount: 0, amountTransferred: 0, skipped: 'No held payouts pending' };
  }

  // Band gets 100% of song_price + tip_amount; Requestly keeps the platform fee
  const totalBandDollars = heldRequests.reduce(
    (sum, r) => sum + (Number(r.song_price) || 0) + (Number(r.tip_amount) || 0),
    0
  );
  const amountCents = Math.round(totalBandDollars * 100);
  if (amountCents <= 0) {
    return { releasedCount: 0, amountTransferred: 0, skipped: 'Held total is $0.00' };
  }

  // Verify available USD platform balance before transferring
  const balance = await stripe.balance.retrieve();
  const usdAvailable = (balance.available || []).find((b) => b.currency === 'usd')?.amount || 0;
  if (usdAvailable < amountCents) {
    console.warn(
      `[Auto-Release] Insufficient available balance ($${(usdAvailable / 100).toFixed(2)} < $${(amountCents / 100).toFixed(2)}) for ${stripeAccountId}; keeping held until funds clear.`
    );
    return {
      releasedCount: 0,
      amountTransferred: 0,
      pendingClearance: true,
      availableDollars: usdAvailable / 100,
      heldDollars: amountCents / 100,
    };
  }

  const requestIds = heldRequests.map((r) => r.id);
  const transfer = await stripe.transfers.create({
    amount: amountCents,
    currency: 'usd',
    destination: stripeAccountId,
    description: `Requestly Auto-Release: ${heldRequests.length} held song request(s)/tip(s)`,
    metadata: {
      bandId: bandIdList[0],
      requestCount: String(heldRequests.length),
    },
  });

  // Mark all held requests as transferred
  await supabase
    .from('requests')
    .update({
      payout_status: 'transferred',
      stripe_transfer_id: transfer.id,
    })
    .in('id', requestIds);

  console.log(
    `[Auto-Release] Transferred $${(amountCents / 100).toFixed(2)} (${heldRequests.length} requests) to ${stripeAccountId} -> ${transfer.id}`
  );

  return {
    releasedCount: heldRequests.length,
    amountTransferred: amountCents / 100,
    transferId: transfer.id,
  };
}
