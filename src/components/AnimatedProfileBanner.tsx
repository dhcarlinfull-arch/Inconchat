interface AnimatedProfileBannerProps {
  src: string | null;
  isVideo?: boolean;
  isGif?: boolean;
  alt?: string;
  className?: string;
  showDefaultAnimated?: boolean;
}

export function AnimatedProfileBanner({
  src,
  isVideo = false,
  isGif = false,
  alt = 'Banner do perfil',
  className = 'h-28',
  showDefaultAnimated = true,
}: AnimatedProfileBannerProps) {
  return (
    <div
      className={`relative w-full overflow-hidden bg-gradient-to-br from-[#161618] via-[#262629] to-black ${className}`}
    >
      {src ? (
        isVideo ? (
          <video
            src={src}
            autoPlay
            loop
            muted
            playsInline
            preload="auto"
            className="h-full w-full transform-gpu object-cover"
          />
        ) : isGif ? (
          <>
            <img
              src={src}
              alt={alt}
              draggable={false}
              className="h-full w-full transform-gpu object-cover select-none"
            />
            <div className="incon-banner-sheen pointer-events-none absolute inset-y-0 -inset-x-1/3 bg-gradient-to-r from-transparent via-white/10 to-transparent" />
          </>
        ) : (
          <>
            <img
              src={src}
              alt={alt}
              draggable={false}
              className="incon-banner-motion h-full w-full transform-gpu object-cover select-none"
            />
            <div className="incon-banner-sheen pointer-events-none absolute inset-y-0 -inset-x-1/3 bg-gradient-to-r from-transparent via-white/12 to-transparent" />
          </>
        )
      ) : showDefaultAnimated ? (
        <div className="incon-banner-sheen pointer-events-none absolute inset-y-0 -inset-x-1/3 bg-gradient-to-r from-transparent via-white/10 to-transparent" />
      ) : null}

      <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/55 via-transparent to-black/20" />
    </div>
  );
}
