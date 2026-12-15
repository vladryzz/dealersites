"use client";

import { ChevronLeft, ChevronRight } from "lucide-react";
import { type CSSProperties, useCallback, useState } from "react";
import { PhotoPlaceholder, VehiclePhoto } from "./VehiclePhoto";

const ARROW =
  "grid size-11 place-items-center rounded-[10px] bg-surface text-ink shadow-float transition hover:bg-well motion-safe:active:scale-95";

/** The photo on show, the one it replaced, and the side it came from. */
type View = { src?: string; previous?: string; from?: "left" | "right" };

/**
 * Main photo, arrows and thumbnails. Photos that fail to load drop out of the gallery.
 * Without JavaScript each thumbnail is a plain link to its photo.
 */
export function PhotoGallery({ photos, title }: { photos: string[]; title: string }) {
  const [failed, setFailed] = useState<string[]>([]);
  const [view, setView] = useState<View>({});
  const onFail = useCallback((src: string) => setFailed((f) => (f.includes(src) ? f : [...f, src])), []);

  const usable = [...new Set(photos)].filter((src) => !failed.includes(src));
  const index = Math.max(0, usable.indexOf(view.src ?? ""));
  const current = usable[index];

  const show = (src: string, from: View["from"]) => {
    if (src !== current) setView({ src, previous: current, from });
  };
  const step = (by: 1 | -1) =>
    show(usable[(index + by + usable.length) % usable.length], by === 1 ? "right" : "left");

  return (
    <div>
      <div className="relative aspect-4/3 overflow-hidden rounded-[18px] bg-well">
        {view.previous && usable.includes(view.previous) && (
          <VehiclePhoto key={`previous ${view.previous}`} src={view.previous} alt="" onFail={onFail} />
        )}
        {current ? (
          <div
            key={current}
            className={`absolute inset-0 ${view.from ? "photo-in" : ""}`}
            style={{ "--photo-from": view.from === "left" ? "-4rem" : "4rem" } as CSSProperties}
          >
            <VehiclePhoto
              src={current}
              alt={usable.length > 1 ? `${title}, photo ${index + 1} of ${usable.length}` : title}
              priority
              onFail={onFail}
            />
          </div>
        ) : (
          <PhotoPlaceholder />
        )}
        {usable.length > 1 && (
          <div className="absolute inset-x-4 bottom-4 flex items-center justify-between">
            <p
              aria-live="polite"
              className="rounded-md bg-deep px-2.5 py-1 text-sm font-medium text-on-deep tabular-nums"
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
                  show(src, i < index ? "left" : "right");
                }}
                className="relative block aspect-4/3 overflow-hidden rounded-lg bg-well outline-offset-2 outline-ink transition-opacity hover:opacity-85 aria-[current]:outline-2"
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
