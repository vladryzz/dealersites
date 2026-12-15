"use client";

import { type ReactNode, useState } from "react";
import { VehiclePhoto } from "./VehiclePhoto";

/** The hero car's photo with its caption, or `fallback` when the photo does not load. */
export function HeroPhoto({
  src,
  alt,
  caption,
  fallback,
}: {
  src: string;
  alt: string;
  caption: ReactNode;
  fallback: ReactNode;
}) {
  const [failed, setFailed] = useState(false);
  if (failed) return fallback;
  return (
    <div className="relative">
      {/* A wide crop, held a little below center: it trims sky and pavement, not the car. */}
      <div className="relative aspect-4/3 overflow-hidden rounded-l-[18px] border border-r-0 border-line bg-well shadow-shot sm:aspect-video lg:aspect-21/9 lg:max-h-160">
        <VehiclePhoto src={src} alt={alt} priority className="object-[50%_60%]" onFail={() => setFailed(true)} />
      </div>
      {caption}
    </div>
  );
}
