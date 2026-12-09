import type { CSSProperties } from 'react';
import { getMemoryAuthToken, resolveApiUrl } from './api.ts';
import type { ChatThemeConfig } from '../types.ts';

export const DEFAULT_CHAT_THEME: ChatThemeConfig = {
  wallpaperType: 'none',
  wallpaperValue: '#000000',
  wallpaperOpacity: 1,
  sentBubbleColor: '#FFFFFF',
  sentTextColor: '#000000',
  receivedBubbleColor: '#1C1C1E',
  receivedTextColor: '#FFFFFF',
  textSize: 'medium',
  bubbleStyle: 'ios',
  themeMode: 'inherit',
  groupWallpaperType: 'none',
  groupWallpaperValue: '#000000',
};

export interface WallpaperPreset {
  id: string;
  label: string;
  category: 'dark' | 'light' | 'minimal';
  type: 'solid' | 'minimal' | 'image';
  value: string;
  previewBg: string;
}

export const WALLPAPER_PRESETS: WallpaperPreset[] = [
  // Dark wallpapers
  { id: 'dark-pure', label: 'Preto Puro', category: 'dark', type: 'solid', value: '#000000', previewBg: '#000000' },
  { id: 'dark-obsidian', label: 'Obsidiana', category: 'dark', type: 'solid', value: '#0B0B0D', previewBg: '#0B0B0D' },
  { id: 'dark-graphite', label: 'Grafite', category: 'dark', type: 'solid', value: '#141416', previewBg: '#141416' },
  { id: 'dark-slate', label: 'Ardósia', category: 'dark', type: 'solid', value: '#181A1F', previewBg: '#181A1F' },
  { id: 'dark-forest', label: 'Verde Noturno', category: 'dark', type: 'solid', value: '#0B1611', previewBg: '#0B1611' },

  // Light wallpapers
  { id: 'light-pure', label: 'Branco Puro', category: 'light', type: 'solid', value: '#FFFFFF', previewBg: '#FFFFFF' },
  { id: 'light-ios', label: 'Cinza iOS', category: 'light', type: 'solid', value: '#F2F2F7', previewBg: '#F2F2F7' },
  { id: 'light-paper', label: 'Papel', category: 'light', type: 'solid', value: '#F7F7F5', previewBg: '#F7F7F5' },
  { id: 'light-mist', label: 'Névoa', category: 'light', type: 'solid', value: '#EBEBF0', previewBg: '#EBEBF0' },

  // Minimalist geometric patterns
  {
    id: 'minimal-dots-dark',
    label: 'Pontos Escuros',
    category: 'minimal',
    type: 'minimal',
    value: 'dots-dark',
    previewBg: '#09090B',
  },
  {
    id: 'minimal-grid-dark',
    label: 'Grade Sutil',
    category: 'minimal',
    type: 'minimal',
    value: 'grid-dark',
    previewBg: '#0C0C0E',
  },
  {
    id: 'minimal-lines-dark',
    label: 'Linhas Diagonais',
    category: 'minimal',
    type: 'minimal',
    value: 'lines-dark',
    previewBg: '#101012',
  },
  {
    id: 'minimal-dots-light',
    label: 'Pontos Claros',
    category: 'minimal',
    type: 'minimal',
    value: 'dots-light',
    previewBg: '#F5F5F7',
  },
  {
    id: 'minimal-arch',
    label: 'Foto Arquitetura',
    category: 'minimal',
    type: 'image',
    value: '/src/assets/images/story_architecture_1795263680032.jpg',
    previewBg: '#101010',
  },
  {
    id: 'minimal-studio',
    label: 'Foto Estúdio',
    category: 'minimal',
    type: 'image',
    value: '/src/assets/images/story_studio_1795263680179.jpg',
    previewBg: '#101010',
  },
];

export const BUBBLE_COLOR_PRESETS = [
  { label: 'Branco Puro', bg: '#FFFFFF', text: '#000000' },
  { label: 'Preto Puro', bg: '#000000', text: '#FFFFFF' },
  { label: 'Grafite iOS', bg: '#1C1C1E', text: '#FFFFFF' },
  { label: 'Cinza Claro', bg: '#E5E5EA', text: '#000000' },
  { label: 'Cinza Médio', bg: '#2C2C2E', text: '#FFFFFF' },
  { label: 'Verde INCON', bg: '#20C878', text: '#000000' },
  { label: 'Verde Profundo', bg: '#124E32', text: '#FFFFFF' },
  { label: 'Azul iOS', bg: '#0A84FF', text: '#FFFFFF' },
];

export function resolveEffectiveTheme(
  globalTheme: ChatThemeConfig,
  overrideTheme: ChatThemeConfig | undefined,
  isGroup: boolean
): ChatThemeConfig {
  if (overrideTheme) return overrideTheme;
  if (isGroup && globalTheme.groupWallpaperType && globalTheme.groupWallpaperType !== 'none') {
    return {
      ...globalTheme,
      wallpaperType: globalTheme.groupWallpaperType,
      wallpaperValue: globalTheme.groupWallpaperValue || globalTheme.wallpaperValue,
    };
  }
  return globalTheme;
}

export function resolveWallpaperImageUrl(url: string): string {
  if (!url) return url;
  let resolvedUrl = url;
  if (resolvedUrl.startsWith('/api/uploads/') && typeof window !== 'undefined') {
    const token = getMemoryAuthToken();
    if (token && !resolvedUrl.includes('token=')) {
      resolvedUrl += (resolvedUrl.includes('?') ? '&' : '?') + `token=${encodeURIComponent(token)}`;
    }
  }
  return resolveApiUrl(resolvedUrl);
}

export function getWallpaperStyle(theme: ChatThemeConfig, appIsDark: boolean): CSSProperties {
  if (theme.wallpaperType === 'none') {
    if (theme.themeMode === 'light') return { backgroundColor: '#EFEAE2' };
    if (theme.themeMode === 'dark') return { backgroundColor: '#000000' };
    return { backgroundColor: appIsDark ? '#000000' : '#EFEAE2' };
  }

  if (theme.wallpaperType === 'solid') {
    return { backgroundColor: theme.wallpaperValue || '#000000' };
  }

  if (theme.wallpaperType === 'image') {
    const resolvedUrl = resolveWallpaperImageUrl(theme.wallpaperValue);
    return {
      backgroundImage: `linear-gradient(rgba(0,0,0,${1 - theme.wallpaperOpacity * 0.55}), rgba(0,0,0,${1 - theme.wallpaperOpacity * 0.55})), url("${resolvedUrl}")`,
      backgroundSize: 'cover',
      backgroundPosition: 'center',
    };
  }

  // Minimal CSS patterns
  if (theme.wallpaperValue === 'dots-dark') {
    return {
      backgroundColor: '#09090B',
      backgroundImage: 'radial-gradient(rgba(255,255,255,0.11) 1px, transparent 1px)',
      backgroundSize: '20px 20px',
    };
  }
  if (theme.wallpaperValue === 'grid-dark') {
    return {
      backgroundColor: '#0B0B0D',
      backgroundImage:
        'linear-gradient(to right, rgba(255,255,255,0.04) 1px, transparent 1px), linear-gradient(to bottom, rgba(255,255,255,0.04) 1px, transparent 1px)',
      backgroundSize: '28px 28px',
    };
  }
  if (theme.wallpaperValue === 'lines-dark') {
    return {
      backgroundColor: '#0E0E10',
      backgroundImage:
        'repeating-linear-gradient(-45deg, rgba(255,255,255,0.03), rgba(255,255,255,0.03) 1px, transparent 1px, transparent 14px)',
    };
  }
  if (theme.wallpaperValue === 'dots-light') {
    return {
      backgroundColor: '#F5F5F7',
      backgroundImage: 'radial-gradient(rgba(0,0,0,0.1) 1px, transparent 1px)',
      backgroundSize: '20px 20px',
    };
  }

  return { backgroundColor: appIsDark ? '#000000' : '#EFEAE2' };
}

export function resolveBubblePalette(
  theme: ChatThemeConfig,
  appIsDark: boolean
): {
  sentBg: string;
  sentText: string;
  receivedBg: string;
  receivedText: string;
  isThreadDark: boolean;
} {
  const isThreadDark =
    theme.themeMode === 'dark'
      ? true
      : theme.themeMode === 'light'
        ? false
        : theme.wallpaperType === 'solid'
          ? !/^#(f|e|d)/i.test(theme.wallpaperValue || '#000000')
          : theme.wallpaperType === 'minimal'
            ? theme.wallpaperValue !== 'dots-light'
            : appIsDark;

  const isDefaultSent =
    theme.sentBubbleColor.toUpperCase() === '#FFFFFF' &&
    theme.sentTextColor.toUpperCase() === '#000000';
  const isDefaultReceived =
    theme.receivedBubbleColor.toUpperCase() === '#1C1C1E' &&
    theme.receivedTextColor.toUpperCase() === '#FFFFFF';

  if (!isThreadDark && isDefaultSent && isDefaultReceived) {
    return {
      sentBg: '#D9FDD3',
      sentText: '#111B21',
      receivedBg: '#FFFFFF',
      receivedText: '#111B21',
      isThreadDark: false,
    };
  }

  return {
    sentBg: theme.sentBubbleColor,
    sentText: theme.sentTextColor,
    receivedBg: theme.receivedBubbleColor,
    receivedText: theme.receivedTextColor,
    isThreadDark,
  };
}
