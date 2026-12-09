import { apiFetch } from './api.ts';

function urlBase64ToUint8Array(base64String: string): Uint8Array {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; ++i) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

export function isWebPushSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    'serviceWorker' in navigator &&
    'PushManager' in window &&
    'Notification' in window
  );
}

export async function subscribeBrowserPush(): Promise<{ subscribed: boolean; error?: string }> {
  if (!isWebPushSupported()) {
    return { subscribed: false, error: 'Notificações Push não suportadas neste navegador.' };
  }

  try {
    const permission =
      Notification.permission === 'granted' ? 'granted' : await Notification.requestPermission();
    if (permission !== 'granted') {
      return { subscribed: false, error: 'Permissão de notificações negada no navegador.' };
    }

    const registration = await navigator.serviceWorker.ready;
    const { publicKey } = await apiFetch<{ publicKey: string }>('/api/push/vapid-key');
    if (!publicKey) {
      return { subscribed: false, error: 'Chave pública VAPID indisponível.' };
    }

    let sub = await registration.pushManager.getSubscription();
    if (!sub) {
      sub = await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(publicKey) as unknown as BufferSource,
      });
    }

    await apiFetch('/api/push/subscribe', {
      method: 'POST',
      body: JSON.stringify({ subscription: sub.toJSON() }),
    });
    return { subscribed: true };
  } catch (err) {
    return {
      subscribed: false,
      error: err instanceof Error ? err.message : 'Falha ao ativar notificações push.',
    };
  }
}

export async function unsubscribeBrowserPush(): Promise<void> {
  if (!isWebPushSupported()) return;
  try {
    const registration = await navigator.serviceWorker.ready;
    const sub = await registration.pushManager.getSubscription();
    if (sub) {
      await apiFetch('/api/push/unsubscribe', {
        method: 'POST',
        body: JSON.stringify({ endpoint: sub.endpoint }),
      });
      await sub.unsubscribe();
    }
  } catch {
    // ignore cleanup failures
  }
}
