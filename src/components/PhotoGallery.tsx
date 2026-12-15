"use client";

import { ChevronLeft, ChevronRight } from "lucide-react";
import { useCallback, useState } from "react";
import { PhotoPlaceholder, VehiclePhoto } from "./VehiclePhoto";

const ARROW =
  "grid size-11 place-items-center rounded-[10px] bg-surface text-ink shadow-[0_1px_2px_rgb(40_30_20/.12)] transition hover:bg-well active:scale-95";

/**
 * Main photo, arrows and thumbnails. Photos that fail to load drop out of the gallery.
 * Without JavaScript each thumbnail is a plain link to its photo.
 */
export function PhotoGallery({ photos, title }: { photos: string[]; title: string }) {
  const [failed, setFailed] = useState<string[]>([]);
  const [selected, setSelected] = useState<string>();
  const onFail = useCallback((src: string) => setFailed((f) => (f.includes(src) ? f : [...f, src])), []);

  const usable = [...new Set(photos)].filter((src) => !failed.includes(src));
  const index = Math.max(0, usable.indexOf(selected ?? ""));
  const step = (by: number) => setSelected(usable[(index + by + usable.length) % usable.length]);

  return (
    <div>
      <div className="relative aspect-4/3 overflow-hidden rounded-[18px] bg-well">
        {usable.length === 0 ? (
          <PhotoPlaceholder />
        ) : (
          <VehiclePhoto
            key={usable[index]}
            src={usable[index]}
            alt={usable.length > 1 ? `${title}, photo ${index + 1} of ${usable.length}` : title}
            priority
            onFail={onFail}
          />
        )}
        {usable.length > 1 && (
          <div className="absolute inset-x-4 bottom-4 flex items-center justify-between">
            <p
              aria-live="polite"
              className="rounded-md bg-ink px-2.5 py-1 text-sm font-medium text-white tabular-nums"
            >
              <span className="sr-only">Photo </span>
              {index + 1} of {usable.length}
            </p>
            <div className="flex gap-2">
              <button type="button" aria-label="Previous photo" onClick={() => step(-1)} className={ARROW}>
                <ChevronLeft aria-hidden className="size-5" strokeWidth={1.5} />
              </button>
              <button type="button" aria-label="Next photo" onClick={() => step(1)} className={ARROW}>
                <ChevronRight aria-hidden className="size-5" strokeWidth={1.5} />
              </button>
            </div>
          </div>
        )}
      </div>
      {usable.length > 1 && (
        <ul className="mt-3 grid grid-cols-4 gap-3 sm:grid-cols-6">
          {usable.map((src, i) => (
            <li key={src}>
              <a
                href={src}
                rel="noreferrer"
                aria-label={`Show photo ${i + 1}`}
                aria-current={i === index ? "true" : undefined}
                onClick={(event) => {
                  event.preventDefault();
                  setSelected(src);
                }}
                className="relative block aspect-4/3 overflow-hidden rounded-lg bg-well outline-offset-2 transition-opacity hover:opacity-85 aria-[current]:outline-2 aria-[current]:outline-ink"
              >
                <VehiclePhoto src={src} alt="" onFail={onFail} />
              </a>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
