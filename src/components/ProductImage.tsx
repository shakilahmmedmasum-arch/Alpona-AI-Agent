import { useEffect, useState } from 'react';
import { Sparkles, ImageOff } from 'lucide-react';

interface ProductImageProps {
  src?: string;
  alt: string;
  className?: string;
  fallbackLabel?: string;
}

export function ProductImage({
  src,
  alt,
  className = 'w-full h-full object-cover object-top',
  fallbackLabel,
}: ProductImageProps) {
  const [failed, setFailed] = useState(false);
  const [retryCount, setRetryCount] = useState(0);

  useEffect(() => {
    setFailed(false);
    setRetryCount(0);
  }, [src]);

  if (!src || failed) {
    return (
      <div
        className={`flex flex-col items-center justify-center bg-gradient-to-br from-[#0c291f] via-[#081d16] to-[#05120d] text-emerald-300/60 p-3 text-center ${className}`}
      >
        <ImageOff className="w-6 h-6 mb-1.5 opacity-60" />
        {fallbackLabel && (
          <span className="text-[11px] leading-tight line-clamp-2 text-emerald-200/70">
            {fallbackLabel}
          </span>
        )}
      </div>
    );
  }

  const canRetry = src.startsWith('/api/media/') || src.startsWith('https://');
  const effectiveSrc =
    retryCount > 0 && canRetry
      ? `${src}${src.includes('?') ? '&' : '?'}r=${retryCount}`
      : src;

  return (
    <img
      src={effectiveSrc}
      alt={alt}
      loading="lazy"
      decoding="async"
      referrerPolicy="no-referrer"
      onError={() => {
        if (retryCount < 2 && canRetry) {
          setTimeout(() => setRetryCount((c) => c + 1), 900);
        } else {
          setFailed(true);
        }
      }}
      className={className}
    />
  );
}

export { Sparkles };
