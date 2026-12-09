import type { PollPayload } from '../types.ts';

export function formatTime(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
}

export function formatConversationDate(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const now = new Date();
  const isToday =
    d.getDate() === now.getDate() &&
    d.getMonth() === now.getMonth() &&
    d.getFullYear() === now.getFullYear();
  if (isToday) return formatTime(iso);

  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  const isYesterday =
    d.getDate() === yesterday.getDate() &&
    d.getMonth() === yesterday.getMonth() &&
    d.getFullYear() === yesterday.getFullYear();
  if (isYesterday) return 'Ontem';

  return d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' });
}

export function formatLastSeen(isOnline?: boolean, lastSeenAt?: string | null): string {
  if (isOnline) return 'Online agora';
  if (!lastSeenAt) return 'Visto por último oculto';
  const d = new Date(lastSeenAt);
  if (Number.isNaN(d.getTime())) return 'Offline';
  const diffMin = Math.floor((Date.now() - d.getTime()) / 60_000);
  if (diffMin < 1) return 'Visto agora há pouco';
  if (diffMin < 60) return `Visto há ${diffMin} min`;
  const diffHours = Math.floor(diffMin / 60);
  if (diffHours < 24) return `Visto às ${formatTime(lastSeenAt)}`;
  return `Visto em ${d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' })}`;
}

export function formatFileSize(bytes: number | null | undefined): string {
  if (!bytes || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function formatCallDuration(seconds: number): string {
  if (!seconds || seconds <= 0) return '00:00';
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

export function isSameCalendarDay(aIso: string, bIso: string): boolean {
  const a = new Date(aIso);
  const b = new Date(bIso);
  if (Number.isNaN(a.getTime()) || Number.isNaN(b.getTime())) return false;
  return (
    a.getDate() === b.getDate() &&
    a.getMonth() === b.getMonth() &&
    a.getFullYear() === b.getFullYear()
  );
}

export function formatChatDayDivider(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const now = new Date();
  if (
    d.getDate() === now.getDate() &&
    d.getMonth() === now.getMonth() &&
    d.getFullYear() === now.getFullYear()
  ) {
    return 'Hoje';
  }
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (
    d.getDate() === yesterday.getDate() &&
    d.getMonth() === yesterday.getMonth() &&
    d.getFullYear() === yesterday.getFullYear()
  ) {
    return 'Ontem';
  }
  const sameYear = d.getFullYear() === now.getFullYear();
  return d.toLocaleDateString('pt-BR', {
    day: 'numeric',
    month: 'short',
    ...(sameYear ? {} : { year: 'numeric' }),
  });
}

export interface LocationPayload {
  lat: number;
  lng: number;
  label: string;
  accuracy?: number;
}

export function parseLocationPayload(content: string): LocationPayload | null {
  if (!content) return null;
  try {
    const parsed = JSON.parse(content) as Partial<LocationPayload>;
    if (
      typeof parsed.lat === 'number' &&
      typeof parsed.lng === 'number' &&
      Number.isFinite(parsed.lat) &&
      Number.isFinite(parsed.lng)
    ) {
      return {
        lat: parsed.lat,
        lng: parsed.lng,
        label: typeof parsed.label === 'string' && parsed.label.trim() ? parsed.label.trim() : 'Localização compartilhada',
        accuracy: typeof parsed.accuracy === 'number' && Number.isFinite(parsed.accuracy) ? Math.round(parsed.accuracy) : undefined,
      };
    }
  } catch {
    // ignore invalid json
  }
  return null;
}

export interface ContactCardPayload {
  userId: string;
  displayName: string;
  inconId: string;
  avatarUrl: string | null;
}

export function parseContactPayload(content: string): ContactCardPayload | null {
  if (!content) return null;
  try {
    const parsed = JSON.parse(content) as Partial<ContactCardPayload>;
    if (typeof parsed.userId === 'string' && typeof parsed.displayName === 'string' && typeof parsed.inconId === 'string') {
      return {
        userId: parsed.userId,
        displayName: parsed.displayName,
        inconId: parsed.inconId,
        avatarUrl: typeof parsed.avatarUrl === 'string' ? parsed.avatarUrl : null,
      };
    }
  } catch {
    // ignore
  }
  return null;
}

export function parsePollPayload(content: string): PollPayload | null {
  if (!content) return null;
  try {
    const parsed = JSON.parse(content) as Partial<PollPayload>;
    if (typeof parsed.question === 'string' && Array.isArray(parsed.options)) {
      const options = parsed.options
        .filter((o) => o && typeof o.id === 'string' && typeof o.text === 'string')
        .map((o) => ({
          id: o.id,
          text: o.text,
          voterIds: Array.isArray(o.voterIds) ? o.voterIds.map(String) : [],
        }));
      if (options.length >= 2) {
        return {
          question: parsed.question,
          allowMultiple: Boolean(parsed.allowMultiple),
          options,
        };
      }
    }
  } catch {
    // ignore invalid poll json
  }
  return null;
}


