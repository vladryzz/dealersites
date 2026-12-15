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
      <div className="relative aspect-4/3 overflow-hidden rounded-[18px] bg-well sm:aspect-16/10 lg:max-h-144 lg:rounded-r-none">
        <VehiclePhoto src={src} alt={alt} priority onFail={() => setFailed(true)} />
      </div>
      {caption}
    </div>
  );
}
