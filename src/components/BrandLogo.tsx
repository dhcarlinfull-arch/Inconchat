import React, { useState } from 'react';

interface BrandLogoProps {
  size?: 'xs' | 'sm' | 'md' | 'lg';
  className?: string;
}

const SIZE_CLASSES: Record<NonNullable<BrandLogoProps['size']>, string> = {
  xs: 'h-7 w-7 rounded-[9px]',
  sm: 'h-9 w-9 rounded-[11px]',
  md: 'h-12 w-12 rounded-2xl',
  lg: 'h-16 w-16 rounded-[20px]',
};

const FALLBACK_TEXT_SIZES: Record<NonNullable<BrandLogoProps['size']>, string> = {
  xs: 'text-[10px]',
  sm: 'text-xs',
  md: 'text-sm',
  lg: 'text-lg',
};

export const BrandLogo: React.FC<BrandLogoProps> = ({ size = 'md', className = '' }) => {
  const [customImgFailed, setCustomImgFailed] = useState(false);

  return (
    <div
      className={`relative inline-flex shrink-0 items-center justify-center overflow-hidden bg-gradient-to-br from-[#1A1A1F] to-black shadow-lg shadow-black/25 ring-1 ring-inset ring-white/20 select-none ${SIZE_CLASSES[size]} ${className}`}
      aria-label="INCONCHAT"
    >
      {!customImgFailed ? (
        <img
          src="/pwa-192x192.png"
          alt="INCONCHAT"
          referrerPolicy="no-referrer"
          className="absolute inset-0 h-full w-full object-cover"
          onError={() => setCustomImgFailed(true)}
        />
      ) : (
        <div className="relative flex h-full w-full items-center justify-center bg-gradient-to-br from-[#20C878] via-[#0A84FF] to-[#004EB3] font-bold tracking-tight text-white">
          <span
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 top-0 h-1/2 bg-gradient-to-b from-white/30 to-transparent"
          />
          <span className={`relative z-10 font-display ${FALLBACK_TEXT_SIZES[size]}`}>IC</span>
        </div>
      )}
    </div>
  );
};
