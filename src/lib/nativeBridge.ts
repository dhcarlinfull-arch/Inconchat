import { Capacitor } from '@capacitor/core';
import { App as CapApp } from '@capacitor/app';
import { Keyboard, KeyboardStyle } from '@capacitor/keyboard';
import { Share } from '@capacitor/share';
import { SplashScreen } from '@capacitor/splash-screen';
import { StatusBar, Style } from '@capacitor/status-bar';

export function isNativePlatform(): boolean {
  try {
    return Capacitor.isNativePlatform();
  } catch {
    return false;
  }
}

export async function syncNativeStatusBar(isDark: boolean): Promise<void> {
  if (!isNativePlatform()) return;
  try {
    await StatusBar.setStyle({ style: isDark ? Style.Dark : Style.Light });
    if (Capacitor.getPlatform() === 'android') {
      await StatusBar.setBackgroundColor({ color: isDark ? '#000000' : '#F2F2F7' });
    }
    if (Capacitor.getPlatform() === 'ios') {
      await Keyboard.setStyle({ style: isDark ? KeyboardStyle.Dark : KeyboardStyle.Light });
    }
  } catch {
    // ignore native plugin errors when running in hybrid/browser fallbacks
  }
}

export function initNativeBridge(options?: { onBack?: () => boolean }): () => void {
  if (!isNativePlatform()) return () => {};

  const listeners: Array<{ remove: () => Promise<void> }> = [];

  SplashScreen.hide().catch(() => {});

  if (Capacitor.getPlatform() === 'ios') {
    Keyboard.setAccessoryBarVisible({ isVisible: false }).catch(() => {});
  }

  CapApp.addListener('backButton', ({ canGoBack }) => {
    const handled = options?.onBack?.();
    if (handled) return;
    if (canGoBack) {
      window.history.back();
    } else {
      CapApp.minimizeApp().catch(() => {});
    }
  })
    .then((handle) => listeners.push(handle))
    .catch(() => {});

  return () => {
    for (const handle of listeners) {
      handle.remove().catch(() => {});
    }
  };
}

export async function shareContent(options: {
  title?: string;
  text?: string;
  url?: string;
}): Promise<boolean> {
  if (isNativePlatform()) {
    try {
      await Share.share(options);
      return true;
    } catch {
      return false;
    }
  }
  if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
    try {
      await navigator.share(options);
      return true;
    } catch {
      return false;
    }
  }
  return false;
}
