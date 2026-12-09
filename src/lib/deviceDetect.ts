export type DetectedDeviceType = 'mobile' | 'tablet' | 'desktop';

export interface DetectedDeviceInfo {
  deviceLabel: string;
  deviceType: DetectedDeviceType;
  osName: string;
  browserName: string;
  isStandalonePwa: boolean;
}

interface NavigatorUAData {
  mobile?: boolean;
  platform?: string;
  brands?: Array<{ brand: string; version: string }>;
  getHighEntropyValues?: (hints: string[]) => Promise<{
    model?: string;
    platform?: string;
    platformVersion?: string;
  }>;
}

function detectBrowserName(ua: string, brands?: Array<{ brand: string; version: string }>): string {
  if (brands && brands.length > 0) {
    const names = brands.map((b) => b.brand);
    if (names.some((n) => n.includes('Edge'))) return 'Microsoft Edge';
    if (names.some((n) => n.includes('Opera'))) return 'Opera';
    if (names.some((n) => n.includes('Brave'))) return 'Brave';
    if (names.some((n) => n.includes('Samsung'))) return 'Samsung Internet';
    if (names.some((n) => n.includes('Google Chrome'))) return 'Google Chrome';
  }
  if (/Edg\//i.test(ua) || /EdgiOS|EdgA/i.test(ua)) return 'Microsoft Edge';
  if (/OPR\//i.test(ua) || /Opera/i.test(ua)) return 'Opera';
  if (/SamsungBrowser/i.test(ua)) return 'Samsung Internet';
  if (/Firefox|FxiOS/i.test(ua)) return 'Firefox';
  if (/CriOS/i.test(ua)) return 'Chrome';
  if (/Chrome\//i.test(ua) && !/Chromium/i.test(ua)) return 'Chrome';
  if (/Safari\//i.test(ua) && !/Chrome|Chromium|CriOS|FxiOS|Edg/i.test(ua)) return 'Safari';
  if (/Chromium/i.test(ua)) return 'Chromium';
  return 'Navegador Web';
}

function detectOsAndDevice(
  ua: string,
  platformHint?: string,
  modelHint?: string,
  platformVersionHint?: string,
  maxTouchPoints = 0
): { deviceType: DetectedDeviceType; osName: string; deviceLabel: string } {
  const cleanModel = (modelHint || '').trim();
  const lowUa = ua.toLowerCase();
  const lowPlatform = (platformHint || '').toLowerCase();

  // iPadOS often masks as Macintosh with touch points > 1
  if (/ipad/i.test(ua) || (/macintosh/i.test(ua) && maxTouchPoints > 1)) {
    const iosVer = ua.match(/OS (\d+[_\d]*)/i)?.[1]?.replace(/_/g, '.');
    return {
      deviceType: 'tablet',
      osName: iosVer ? `iPadOS ${iosVer.split('.').slice(0, 2).join('.')}` : 'iPadOS',
      deviceLabel: 'iPad',
    };
  }

  if (/iphone/i.test(ua)) {
    const iosVer = ua.match(/OS (\d+[_\d]*)/i)?.[1]?.replace(/_/g, '.');
    return {
      deviceType: 'mobile',
      osName: iosVer ? `iOS ${iosVer.split('.').slice(0, 2).join('.')}` : 'iOS',
      deviceLabel: 'iPhone',
    };
  }

  if (/android/i.test(ua) || lowPlatform === 'android') {
    const androidVer = ua.match(/Android\s([\d.]+)/i)?.[1];
    const osName = androidVer ? `Android ${androidVer.split('.').slice(0, 2).join('.')}` : 'Android';
    const isTablet = /tablet|sm-t|sm-x|lenovo tab|ipad/i.test(ua) || (!/mobile/i.test(ua) && !/iphone/i.test(ua));

    let modelLabel = cleanModel;
    if (!modelLabel) {
      // Try parsing Android device code inside UA: "; <model> Build/"
      const match = ua.match(/Android[^;)]*;\s*([^;)]+?)\s*(?:Build\/|\))/i);
      const raw = match?.[1]?.trim() || '';
      if (raw && !/^wv$|^k$/i.test(raw) && !/^linux/i.test(raw)) {
        modelLabel = raw;
      }
    }

    let friendly = modelLabel;
    if (/^sm-/i.test(friendly)) friendly = `Samsung Galaxy (${friendly})`;
    else if (/^pixel/i.test(friendly)) friendly = `Google ${friendly}`;
    else if (/^moto/i.test(friendly)) friendly = `Motorola ${friendly}`;
    else if (/^(22|23|24|m2|redmi|poco|mi )/i.test(friendly)) friendly = `Xiaomi ${friendly}`;

    return {
      deviceType: isTablet ? 'tablet' : 'mobile',
      osName,
      deviceLabel: friendly || (isTablet ? 'Tablet Android' : 'Celular Android'),
    };
  }

  if (/windows/i.test(ua) || lowPlatform === 'windows') {
    let winVer = 'Windows';
    const major = Number((platformVersionHint || '').split('.')[0] || 0);
    if (major >= 13) winVer = 'Windows 11';
    else if (/Windows NT 10\.0/i.test(ua)) winVer = major > 0 && major < 13 ? 'Windows 10' : 'Windows 10/11';
    return {
      deviceType: 'desktop',
      osName: winVer,
      deviceLabel: `PC ${winVer}`,
    };
  }

  if (/cros/i.test(ua) || lowPlatform === 'chromeos') {
    return {
      deviceType: 'desktop',
      osName: 'ChromeOS',
      deviceLabel: 'Chromebook',
    };
  }

  if (/macintosh|mac os x/i.test(ua) || lowPlatform === 'macos') {
    return {
      deviceType: 'desktop',
      osName: 'macOS',
      deviceLabel: 'Mac (macOS)',
    };
  }

  if (lowUa.includes('linux') || lowPlatform === 'linux') {
    return {
      deviceType: 'desktop',
      osName: 'Linux',
      deviceLabel: 'PC Linux',
    };
  }

  return {
    deviceType: 'desktop',
    osName: 'Web',
    deviceLabel: 'Computador / Navegador',
  };
}

export function getDetectedDeviceSnapshot(): DetectedDeviceInfo {
  if (typeof navigator === 'undefined') {
    return {
      deviceLabel: 'Navegador Web',
      deviceType: 'desktop',
      osName: 'Web',
      browserName: 'Navegador Web',
      isStandalonePwa: false,
    };
  }

  const nav = navigator as Navigator & {
    userAgentData?: NavigatorUAData;
    standalone?: boolean;
  };
  const ua = nav.userAgent || '';
  const uaData = nav.userAgentData;
  const maxTouch = typeof nav.maxTouchPoints === 'number' ? nav.maxTouchPoints : 0;
  const isStandalonePwa =
    Boolean(nav.standalone) ||
    (typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(display-mode: standalone)').matches);

  const browserName = isStandalonePwa
    ? `${detectBrowserName(ua, uaData?.brands)} (App)`
    : detectBrowserName(ua, uaData?.brands);
  const { deviceType, osName, deviceLabel } = detectOsAndDevice(
    ua,
    uaData?.platform,
    undefined,
    undefined,
    maxTouch
  );

  return {
    deviceLabel,
    deviceType,
    osName,
    browserName,
    isStandalonePwa,
  };
}

export async function detectDeviceDetails(): Promise<DetectedDeviceInfo> {
  const snap = getDetectedDeviceSnapshot();
  if (typeof navigator === 'undefined') return snap;

  const nav = navigator as Navigator & {
    userAgentData?: NavigatorUAData;
    standalone?: boolean;
  };
  if (!nav.userAgentData?.getHighEntropyValues) return snap;

  try {
    const entropy = await nav.userAgentData.getHighEntropyValues(['model', 'platform', 'platformVersion']);
    const maxTouch = typeof nav.maxTouchPoints === 'number' ? nav.maxTouchPoints : 0;
    const { deviceType, osName, deviceLabel } = detectOsAndDevice(
      nav.userAgent || '',
      entropy.platform || nav.userAgentData.platform,
      entropy.model,
      entropy.platformVersion,
      maxTouch
    );
    return {
      deviceLabel,
      deviceType,
      osName,
      browserName: snap.browserName,
      isStandalonePwa: snap.isStandalonePwa,
    };
  } catch {
    return snap;
  }
}
