import React, { memo, useEffect, useState } from 'react';
import { resolveApiUrl } from './api.ts';

// Regex with a single outer capturing group matching keycap, regional flag, subdivision flag,
// skin-toned, variation-selected, and zero-width-joiner compound emojis.
export const EMOJI_REGEX =
  /((?:[0-9#*]\uFE0F?\u20E3|\p{Regional_Indicator}{2}|\p{Extended_Pictographic}[\u{E0020}-\u{E007E}]+\u{E007F}|\p{Extended_Pictographic}(?:\uFE0F|\uFE0E)?(?:[\u{1F3FB}-\u{1F3FF}])?(?:\uFE0F|\uFE0E)?(?:\u200D(?:\p{Extended_Pictographic}(?:\uFE0F|\uFE0E)?(?:[\u{1F3FB}-\u{1F3FF}])?(?:\uFE0F|\uFE0E)?))*))/gu;

export function getIosEmojiFilename(char: string): string {
  if (!char) return '';
  const codePoints: string[] = [];
  for (const c of char) {
    const cp = c.codePointAt(0);
    if (cp !== undefined) {
      codePoints.push(cp.toString(16).padStart(4, '0').toLowerCase());
    }
  }
  return codePoints.join('-');
}

export function getIosEmojiUrl(char: string): string {
  const filename = getIosEmojiFilename(char);
  return resolveApiUrl(`/assets/emojis/apple/${filename}.png`);
}

interface IosEmojiProps {
  char: string;
  size?: number | string;
  className?: string;
  alt?: string;
}

export const IosEmoji = memo(function IosEmoji({
  char,
  size,
  className = '',
  alt,
}: IosEmojiProps) {
  const [failed, setFailed] = useState(false);
  const [altAttempt, setAltAttempt] = useState(0);

  useEffect(() => {
    setFailed(false);
    setAltAttempt(0);
  }, [char]);

  const style: React.CSSProperties | undefined = size
    ? {
        width: typeof size === 'number' ? `${size}px` : size,
        height: typeof size === 'number' ? `${size}px` : size,
      }
    : undefined;

  if (failed || !char) {
    return (
      <span
        style={size ? { fontSize: typeof size === 'number' ? `${size}px` : size, lineHeight: 1 } : undefined}
        className={`emoji-ios inline-block select-none ${className}`}
      >
        {char}
      </span>
    );
  }

  const baseFilename = getIosEmojiFilename(char);
  let relativeEmojiUrl = `/assets/emojis/apple/${baseFilename}.png`;
  if (altAttempt === 1) {
    if (baseFilename.includes('-fe0f')) {
      const stripped = baseFilename.replace(/-fe0f/g, '');
      relativeEmojiUrl = `/assets/emojis/apple/${stripped}.png`;
    } else {
      relativeEmojiUrl = `/assets/emojis/apple/${baseFilename}-fe0f.png`;
    }
  } else if (altAttempt === 2 && baseFilename.includes('-fe0f')) {
    const endStripped = baseFilename.replace(/-fe0f$/, '');
    relativeEmojiUrl = `/assets/emojis/apple/${endStripped}.png`;
  }
  const resolvedUrl = resolveApiUrl(relativeEmojiUrl);

  return (
    <img
      src={resolvedUrl}
      alt={alt || char}
      loading="lazy"
      decoding="async"
      draggable={false}
      referrerPolicy="no-referrer"
      style={style}
      onError={() => {
        if (altAttempt === 0) {
          setAltAttempt(1);
        } else if (altAttempt === 1 && baseFilename.includes('-fe0f')) {
          setAltAttempt(2);
        } else {
          setFailed(true);
        }
      }}
      className={`inline-block align-[-0.2em] pointer-events-none select-none object-contain ${className || 'h-[1.25em] w-[1.25em]'}`}
    />
  );
});

export function countEmojisOnly(text: string): number | null {
  const trimmed = text.trim();
  if (!trimmed) return null;
  const matches = trimmed.match(EMOJI_REGEX);
  if (!matches) return null;
  const remaining = trimmed.replace(EMOJI_REGEX, '').trim();
  if (remaining.length === 0 && matches.length >= 1 && matches.length <= 3) {
    return matches.length;
  }
  return null;
}

interface IosEmojiTextProps {
  text: string;
  className?: string;
  enableFormatting?: boolean;
}

const BOLD_TOKEN_REGEX = /(\*\*[^\s*](?:[^*\n]*?[^\s*])?\*\*|\*[^\s*](?:[^*\n]*?[^\s*])?\*)/g;

function renderEmojiRuns(segment: string, keyPrefix: string) {
  const parts = segment.split(EMOJI_REGEX);
  return parts.map((part, index) => {
    if (!part) return null;
    if (index % 2 === 1) {
      return <IosEmoji key={`${keyPrefix}-em-${index}`} char={part} />;
    }
    return <React.Fragment key={`${keyPrefix}-tx-${index}`}>{part}</React.Fragment>;
  });
}

export const IosEmojiText = memo(function IosEmojiText({
  text,
  className = '',
  enableFormatting = true,
}: IosEmojiTextProps) {
  if (!text) return null;

  const emojiOnlyCount = countEmojisOnly(text);
  if (emojiOnlyCount !== null) {
    const emojis = text.trim().match(EMOJI_REGEX) || [];
    const size = emojiOnlyCount === 1 ? 46 : emojiOnlyCount === 2 ? 38 : 32;
    return (
      <span className={`inline-flex flex-wrap items-center gap-1.5 py-1 ${className}`}>
        {emojis.map((em, idx) => (
          <IosEmoji key={`${em}-${idx}`} char={em} size={size} className="drop-shadow-sm" />
        ))}
      </span>
    );
  }

  if (!enableFormatting || !text.includes('*')) {
    return <span className={className}>{renderEmojiRuns(text, 'plain')}</span>;
  }

  const segments = text.split(BOLD_TOKEN_REGEX);
  if (segments.length === 1) {
    return <span className={className}>{renderEmojiRuns(text, 'plain')}</span>;
  }

  return (
    <span className={className}>
      {segments.map((seg, idx) => {
        if (!seg) return null;
        if (idx % 2 === 1) {
          const inner = seg.startsWith('**') && seg.endsWith('**')
            ? seg.slice(2, -2)
            : seg.slice(1, -1);
          return (
            <strong key={`b-${idx}`} className="font-bold">
              {renderEmojiRuns(inner, `b-${idx}`)}
            </strong>
          );
        }
        return <React.Fragment key={`n-${idx}`}>{renderEmojiRuns(seg, `n-${idx}`)}</React.Fragment>;
      })}
    </span>
  );
});
