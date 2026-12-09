import { useEffect, useState } from 'react';
import { getInitials } from '../lib/format.ts';
import { isVideoMedia, useAuthorizedMediaUrl } from '../lib/media.ts';

interface AvatarProps {
  src?: string | null;
  name: string;
  size?: 'xs' | 'sm' | 'md' | 'lg' | 'xl';
  isOnline?: boolean;
  ringColor?: 'green' | 'muted' | 'none';
}

const SIZE_MAP = {
  xs: 'w-7 h-7 text-[11px]',
  sm: 'w-9 h-9 text-xs',
  md: 'w-12 h-12 text-sm',
  lg: 'w-14 h-14 text-base',
  xl: 'w-20 h-20 text-xl',
};

export function Avatar({ src, name, size = 'md', isOnline, ringColor = 'none' }: AvatarProps) {
  const { resolvedUrl, mimeType, failed } = useAuthorizedMediaUrl(src);
  const [mediaFailed, setMediaFailed] = useState(false);

  useEffect(() => {
    setMediaFailed(false);
  }, [src, resolvedUrl]);

  const showAsVideo = isVideoMedia(src, mimeType);

  const ringClass =
    ringColor === 'green'
      ? 'ring-2 ring-black ring-offset-2 ring-offset-white dark:ring-white dark:ring-offset-black'
      : ringColor === 'muted'
        ? 'ring-2 ring-black/15 ring-offset-2 ring-offset-white dark:ring-white/25 dark:ring-offset-black'
        : '';

  return (
    <div className={`relative inline-flex shrink-0 items-center justify-center rounded-full ${SIZE_MAP[size]} ${ringClass}`}>
      {resolvedUrl && !failed && !mediaFailed ? (
        showAsVideo ? (
          <video
            src={resolvedUrl}
            autoPlay
            loop
            muted
            playsInline
            disablePictureInPicture
            preload="metadata"
            aria-label={name}
            onError={() => setMediaFailed(true)}
            className="pointer-events-none h-full w-full rounded-full bg-[#E5E5EA] object-cover dark:bg-[#1C1C1E]"
          />
        ) : (
          <img
            src={resolvedUrl}
            alt={name}
            referrerPolicy="no-referrer"
            onError={() => setMediaFailed(true)}
            className="h-full w-full rounded-full bg-[#E5E5EA] object-cover dark:bg-[#1C1C1E]"
          />
        )
      ) : (
        <div className="flex h-full w-full items-center justify-center rounded-full bg-black font-semibold tracking-tight text-white dark:bg-[#2C2C2E] dark:text-white">
          {getInitials(name)}
        </div>
      )}
      {isOnline && (
        <span
          aria-label="Online"
          className="absolute bottom-0 right-0 h-3 w-3 rounded-full border-2 border-white bg-[#30D158] dark:border-black dark:bg-[#30D158]"
        />
      )}
    </div>
  );
}
