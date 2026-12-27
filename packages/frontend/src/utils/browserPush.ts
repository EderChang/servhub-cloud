import { notificationsApi } from '../api';

export type BrowserPushState =
  | 'checking'
  | 'unsupported'
  | 'default'
  | 'denied'
  | 'enabled';

function isSupported() {
  return window.isSecureContext
    && 'serviceWorker' in navigator
    && 'PushManager' in window
    && 'Notification' in window;
}

function urlBase64ToUint8Array(value: string) {
  const padding = '='.repeat((4 - value.length % 4) % 4);
  const base64 = (value + padding).replace(/-/g, '+').replace(/_/g, '/');
  const raw = window.atob(base64);
  return Uint8Array.from([...raw].map((character) => character.charCodeAt(0)));
}

function arrayBufferToBase64Url(value: ArrayBuffer | null) {
  if (!value) return '';
  const binary = Array.from(new Uint8Array(value), (byte) => String.fromCharCode(byte)).join('');
  return window.btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function serializeSubscription(subscription: PushSubscription) {
  const json = subscription.toJSON();
  if (!json.endpoint || !json.keys?.p256dh || !json.keys.auth) {
    throw new Error('浏览器推送订阅信息不完整');
  }
  return {
    endpoint: json.endpoint,
    expirationTime: json.expirationTime,
    keys: { p256dh: json.keys.p256dh, auth: json.keys.auth },
  };
}

async function getRegistration() {
  const base = import.meta.env.BASE_URL || '/';
  return navigator.serviceWorker.register(`${base}servhub-sw.js`, { scope: base });
}

export async function getBrowserPushState(): Promise<BrowserPushState> {
  if (!isSupported()) return 'unsupported';
  if (Notification.permission === 'denied') return 'denied';
  if (Notification.permission !== 'granted') return 'default';
  const [{ publicKey }, registration] = await Promise.all([
    notificationsApi.browserPushConfig(),
    getRegistration(),
  ]);
  let subscription = await registration.pushManager.getSubscription();
  if (!subscription) return 'default';
  if (arrayBufferToBase64Url(subscription.options.applicationServerKey) !== publicKey) {
    await subscription.unsubscribe();
    subscription = await registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(publicKey),
    });
  }
  await notificationsApi.subscribeBrowserPush(serializeSubscription(subscription));
  return 'enabled';
}

export async function enableBrowserPush(): Promise<BrowserPushState> {
  if (!isSupported()) return 'unsupported';
  const permission = await Notification.requestPermission();
  if (permission === 'denied') return 'denied';
  if (permission !== 'granted') return 'default';

  const [{ publicKey }, registration] = await Promise.all([
    notificationsApi.browserPushConfig(),
    getRegistration(),
  ]);
  const existing = await registration.pushManager.getSubscription();
  const subscription = existing ?? await registration.pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey: urlBase64ToUint8Array(publicKey),
  });
  await notificationsApi.subscribeBrowserPush(serializeSubscription(subscription));
  return 'enabled';
}

export async function disableBrowserPush(): Promise<BrowserPushState> {
  if (!isSupported()) return 'unsupported';
  const registration = await getRegistration();
  const subscription = await registration.pushManager.getSubscription();
  if (subscription) {
    await notificationsApi.unsubscribeBrowserPush(subscription.endpoint);
    await subscription.unsubscribe();
  }
  return Notification.permission === 'denied' ? 'denied' : 'default';
}
