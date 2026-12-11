// netlify/functions/lib/paymentSecurity.js
// Server-side anti-card-testing guard for payment endpoints:
// 1. Origin & User-Agent bot filter
// 2. Per-IP, per-device, and global rate limiting (L1 memory + L2 Supabase app_settings)
// 3. Cloudflare Turnstile verification (when TURNSTILE_SECRET_KEY is configured)
// 4. Authoritative Supabase check that the band is live (events.status = 'live' & accepting_requests = true)

import crypto from 'crypto';

const WINDOW_MS = 10 * 60 * 1000; // 10 minutes
const MAX_PER_IP = 5;
const MAX_PER_DEVICE = 4;
const MAX_GLOBAL = 30;

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// L1 warm-container memory cache
const memoryRateMap = new Map();

function hashKey(raw) {
  return crypto.createHash('sha256').update(String(raw || '')).digest('hex').slice(0, 24);
}

export function getClientIp(event) {
  const h = event?.headers || {};
  const raw =
    h['x-nf-client-connection-ip'] ||
    h['x-forwarded-for']?.split(',')[0]?.trim() ||
    h['client-ip'] ||
    'unknown';
  return String(raw).trim();
}

function isAllowedOrigin(urlStr) {
  if (!urlStr) return false;
  try {
    const parsed = new URL(urlStr);
    const host = parsed.hostname.toLowerCase();
    return (
      host === 'requestly.live' ||
      host === 'www.requestly.live' ||
      host.endsWith('.netlify.app') ||
      host === 'localhost' ||
      host === '127.0.0.1'
    );
  } catch {
    return false;
  }
}

export function getCorsHeaders(event) {
  const origin = event?.headers?.origin || event?.headers?.Origin || '';
  const allowOrigin = isAllowedOrigin(origin) ? origin : 'https://requestly.live';
  return {
    'Access-Control-Allow-Origin': allowOrigin,
    'Access-Control-Allow-Headers': 'Content-Type, X-Device-Id',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Content-Type': 'application/json',
  };
}

export function checkOriginAndBotHeaders(event) {
  const h = event?.headers || {};
  const ua = (h['user-agent'] || h['User-Agent'] || '').trim();
  if (!ua || ua.length < 8) {
    return { ok: false, statusCode: 403, error: 'Automated requests are not permitted.' };
  }

  const origin = h.origin || h.Origin || '';
  const referer = h.referer || h.Referer || '';
  if (origin && !isAllowedOrigin(origin)) {
    return { ok: false, statusCode: 403, error: 'Invalid request origin.' };
  }
  if (!origin && referer && !isAllowedOrigin(referer)) {
    return { ok: false, statusCode: 403, error: 'Invalid request referer.' };
  }
  return { ok: true };
}

function checkMemoryLimit(key, limit, now) {
  const entry = memoryRateMap.get(key) || [];
  const fresh = entry.filter((ts) => now - ts < WINDOW_MS);
  if (fresh.length >= limit) {
    memoryRateMap.set(key, fresh);
    return false;
  }
  fresh.push(now);
  memoryRateMap.set(key, fresh);
  return true;
}

async function checkPersistentLimit(supabase, key, limit, now) {
  if (!supabase) return true;
  try {
    const { data } = await supabase
      .from('app_settings')
      .select('value')
      .eq('key', key)
      .maybeSingle();

    let timestamps = [];
    if (data?.value) {
      try {
        const parsed = JSON.parse(data.value);
        if (Array.isArray(parsed)) {
          timestamps = parsed.filter((ts) => typeof ts === 'number' && now - ts < WINDOW_MS);
        }
      } catch {
        timestamps = [];
      }
    }

    if (timestamps.length >= limit) {
      return false;
    }

    timestamps.push(now);
    await supabase.from('app_settings').upsert(
      {
        key,
        value: JSON.stringify(timestamps),
        updated_at: new Date(now).toISOString(),
      },
      { onConflict: 'key' }
    );
    return true;
  } catch (err) {
    console.warn('[paymentSecurity] Persistent rate-limit fallback warning:', err.message);
    return true;
  }
}

export async function enforceRateLimit({ event, supabase, deviceId = '' }) {
  const now = Date.now();
  const ip = getClientIp(event);
  const ua = event?.headers?.['user-agent'] || event?.headers?.['User-Agent'] || '';
  const effectiveDevice = (deviceId || '').trim() || `ua:${ua}`;

  const ipKey = `rl_ip_${hashKey(ip)}`;
  const devKey = `rl_dev_${hashKey(effectiveDevice)}`;
  const globalKey = 'rl_global_payment';

  // Fast L1 check
  if (
    !checkMemoryLimit(ipKey, MAX_PER_IP, now) ||
    !checkMemoryLimit(devKey, MAX_PER_DEVICE, now) ||
    !checkMemoryLimit(globalKey, MAX_GLOBAL, now)
  ) {
    return {
      ok: false,
      statusCode: 429,
      error: 'Too many payment attempts. Please wait a few minutes before trying again.',
    };
  }

  // Persistent L2 check across cold starts
  const [ipOk, devOk, globalOk] = await Promise.all([
    checkPersistentLimit(supabase, ipKey, MAX_PER_IP, now),
    checkPersistentLimit(supabase, devKey, MAX_PER_DEVICE, now),
    checkPersistentLimit(supabase, globalKey, MAX_GLOBAL, now),
  ]);

  if (!ipOk || !devOk || !globalOk) {
    return {
      ok: false,
      statusCode: 429,
      error: 'Too many payment attempts. Please wait a few minutes before trying again.',
    };
  }

  return { ok: true, ip };
}

export async function verifyTurnstile({ token, clientIp }) {
  const secret = process.env.TURNSTILE_SECRET_KEY;
  if (!secret) {
    return { ok: true, skipped: true };
  }

  if (!token || typeof token !== 'string' || token.trim().length < 10) {
    return {
      ok: false,
      statusCode: 403,
      error: 'Please complete the security check before paying.',
    };
  }

  try {
    const formData = new URLSearchParams();
    formData.append('secret', secret);
    formData.append('response', token.trim());
    if (clientIp && clientIp !== 'unknown') {
      formData.append('remoteip', clientIp);
    }

    const res = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST',
      body: formData,
    });
    const data = await res.json();
    if (!data.success) {
      return {
        ok: false,
        statusCode: 403,
        error: 'Security verification failed. Please refresh and try again.',
      };
    }
    return { ok: true };
  } catch (err) {
    console.error('[paymentSecurity] Turnstile verify error:', err.message);
    return {
      ok: false,
      statusCode: 503,
      error: 'Unable to verify security check. Please try again.',
    };
  }
}

export async function verifyBandIsLive({ supabase, bandId, eventId, amountInCents }) {
  if (!bandId || !UUID_REGEX.test(String(bandId))) {
    return {
      ok: false,
      statusCode: 400,
      error: 'Valid band profile is required.',
    };
  }

  if (!Number.isFinite(amountInCents) || amountInCents < 200 || amountInCents > 500000) {
    return {
      ok: false,
      statusCode: 400,
      error: 'Invalid payment amount.',
    };
  }

  if (!supabase) {
    return {
      ok: false,
      statusCode: 500,
      error: 'Payment verification service unavailable.',
    };
  }

  const { data: bandProfile, error: profErr } = await supabase
    .from('profiles')
    .select('id, accepting_requests, stripe_account_id, active_event_id')
    .eq('id', bandId)
    .maybeSingle();

  if (profErr || !bandProfile) {
    return {
      ok: false,
      statusCode: 404,
      error: 'Performer profile not found.',
    };
  }

  if (!bandProfile.accepting_requests) {
    return {
      ok: false,
      statusCode: 403,
      error: 'This band is not currently accepting requests.',
    };
  }

  let eventQuery = supabase
    .from('events')
    .select('id, status')
    .eq('band_id', bandId)
    .eq('status', 'live')
    .limit(1);

  if (eventId && UUID_REGEX.test(String(eventId))) {
    eventQuery = eventQuery.eq('id', eventId);
  }

  const { data: liveEvents, error: evErr } = await eventQuery;
  if (evErr || !liveEvents || liveEvents.length === 0) {
    return {
      ok: false,
      statusCode: 403,
      error: 'No live event is active for this band right now.',
    };
  }

  return {
    ok: true,
    bandProfile,
    liveEventId: liveEvents[0].id,
  };
}
