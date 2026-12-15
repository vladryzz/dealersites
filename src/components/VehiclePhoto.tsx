"use client";

import { Car } from "lucide-react";
import { useCallback, useState } from "react";

/** Fills its positioned parent. Shown for a car with no photo, or one that failed to load. */
export function PhotoPlaceholder() {
  return (
    <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-well text-sm text-ink-2">
      <Car aria-hidden className="size-8" strokeWidth={1.25} />
      Photo coming soon
    </div>
  );
}

/**
 * A vehicle photo filling its positioned parent. When it fails to load it shows the
 * placeholder, or calls `onFail` if the parent wants to handle that itself.
 *
 * Plain <img> on purpose: photo hosts come from the dealer's feed, and letting Next's image
 * optimizer fetch any host would make our server an open proxy. Here only the visitor's
 * browser requests the photo.
 */
export function VehiclePhoto({
  src,
  alt,
  priority = false,
  className = "",
  onFail,
}: {
  src: string | undefined;
  alt: string;
  priority?: boolean;
  className?: string;
  onFail?: (src: string) => void;
}) {
  const [failedSrc, setFailedSrc] = useState<string>();

  const fail = useCallback(() => {
    setFailedSrc(src);
    if (src) onFail?.(src);
  }, [src, onFail]);

  // The photo can fail before React attaches onError, so also check when the element mounts.
  const checkAlreadyFailed = useCallback(
    (img: HTMLImageElement | null) => {
      if (img?.complete && img.naturalWidth === 0) fail();
    },
    [fail],
  );

  if (!src || failedSrc === src) return <PhotoPlaceholder />;
  return (
    // eslint-disable-next-line @next/next/no-img-element -- see the comment above
    <img
      key={src}
      ref={checkAlreadyFailed}
      src={src}
      alt={alt}
      loading={priority ? "eager" : "lazy"}
      fetchPriority={priority ? "high" : "auto"}
      decoding="async"
      referrerPolicy="no-referrer"
      onError={fail}
      className={`vehicle-photo absolute inset-0 size-full object-cover ${className}`}
    />
  );
}
