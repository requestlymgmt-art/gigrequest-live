// src/utils/pwa.js
// Service Worker registration, Web Push subscription management, and OS notification helpers
import { supabase } from '../lib/supabase';

export const VAPID_PUBLIC_KEY =
  import.meta.env.VITE_VAPID_PUBLIC_KEY ||
  'BO5inIrPCBheyBUA60bo5pVehJCSg_aqBLSAxp_VEbqQSQDShwScvvYi_uRrcxRW7xfAlvKLJ2MCScw82d6qGrY';

function urlBase64ToUint8Array(base64String) {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; i += 1) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

export async function registerServiceWorker() {
  if (!('serviceWorker' in navigator)) return null;
  try {
    const reg = await navigator.serviceWorker.register('/sw.js', { scope: '/' });
    return reg;
  } catch (err) {
    console.warn('Service worker registration failed:', err);
    return null;
  }
}

export function isIosDevice() {
  if (typeof navigator === 'undefined') return false;
  return /iPad|iPhone|iPod/.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
}

export function isStandalonePwa() {
  if (typeof window === 'undefined') return false;
  return (
    window.matchMedia?.('(display-mode: standalone)').matches ||
    window.navigator?.standalone === true
  );
}

export async function subscribeToPushNotifications(bandId) {
  if (isIosDevice() && !isStandalonePwa()) {
    throw new Error('IOS_NEEDS_HOME_SCREEN');
  }

  if (!('Notification' in window) || !('serviceWorker' in navigator)) {
    throw new Error('Push notifications require HTTPS and a supported browser (or Add to Home Screen on iPhone/iPad).');
  }

  const permission = await Notification.requestPermission();
  if (permission !== 'granted') {
    throw new Error('Notification permission was denied.');
  }

  const registration = (await navigator.serviceWorker.getRegistration('/')) || (await registerServiceWorker());
  if (!registration) {
    throw new Error('Service Worker is not ready yet.');
  }

  await navigator.serviceWorker.ready;

  if ('PushManager' in window) {
    let subscription = await registration.pushManager.getSubscription();
    if (!subscription) {
      subscription = await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(VAPID_PUBLIC_KEY),
      });
    }

    if (bandId && subscription) {
      const subJson = subscription.toJSON();
      const { error: dbErr } = await supabase.from('push_subscriptions').upsert(
        {
          band_id: bandId,
          endpoint: subJson.endpoint,
          subscription: subJson,
        },
        { onConflict: 'endpoint' }
      );
      if (dbErr) {
        console.warn('Could not save push subscription to Supabase:', dbErr.message);
        throw new Error(`Push enabled on device, but failed to save to database: ${dbErr.message}`);
      }
    }
    return subscription;
  }

  return null;
}

export async function getActivePushSubscription() {
  if (!('Notification' in window) || Notification.permission !== 'granted') return null;
  if (!('serviceWorker' in navigator) || !('PushManager' in window)) return null;
  try {
    const reg = await navigator.serviceWorker.getRegistration('/');
    if (!reg) return null;
    return await reg.pushManager.getSubscription();
  } catch {
    return null;
  }
}

export async function showLocalPushNotification(title, body, url = '/dashboard') {
  if (!('Notification' in window) || Notification.permission !== 'granted') return;
  try {
    const reg = await navigator.serviceWorker?.getRegistration('/');
    if (reg?.active) {
      reg.active.postMessage({
        type: 'SHOW_NOTIFICATION',
        title,
        body,
        url,
      });
      return;
    }
    if (reg) {
      await reg.showNotification(title, {
        body,
        icon: '/mainlogo1.png',
        badge: '/pwa-icon-192.png',
        data: { url },
      });
      return;
    }
    new Notification(title, { body, icon: '/pwa-icon-192.png' });
  } catch (err) {
    console.warn('Local notification warning:', err);
  }
}

export async function isPushSubscribed() {
  const sub = await getActivePushSubscription();
  return Boolean(sub);
}

export async function triggerBandPushNotification({ bandId, songTitle, fanName, totalEarned, tag }) {
  if (!bandId) return { success: false, sent: 0, error: 'Missing bandId' };
  try {
    const res = await fetch('/.netlify/functions/send-push', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        bandId,
        title: `🎵 New Request: ${songTitle || 'Song Request'}`,
        message: `${fanName || 'A fan'} just paid +$${Number(totalEarned || 0).toFixed(2)}!`,
        url: '/dashboard',
        tag: tag || `req-${Date.now()}`,
      }),
    });
    const data = await res.json();
    return data;
  } catch (err) {
    return { success: false, sent: 0, error: err.message };
  }
}
