"use client";

import { useEffect, useRef, useState } from "react";

/** How far from its edge the glass bends what is behind it, and by how much at most, in pixels. */
const BEZEL = 14;
const BEND = 56;

/**
 * Tells the filter where to look for each pixel: red is left to right, blue is top to bottom, and the grey in the
 * middle is "right here". So only the edge bends.
 */
function lensMap(width: number, height: number, radius: number): string {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><defs><linearGradient id="x"><stop stop-color="#000"/><stop offset="1" stop-color="#f00"/></linearGradient><linearGradient id="y" x2="0" y2="1"><stop stop-color="#000"/><stop offset="1" stop-color="#00f"/></linearGradient></defs><rect width="100%" height="100%" fill="#000"/><rect width="100%" height="100%" fill="url(#x)"/><rect width="100%" height="100%" fill="url(#y)" style="mix-blend-mode:screen"/><rect x="${BEZEL}" y="${BEZEL}" width="${Math.max(0, width - 2 * BEZEL)}" height="${Math.max(0, height - 2 * BEZEL)}" rx="${Math.max(0, radius - BEZEL / 2)}" fill="#800080" style="filter:blur(${BEZEL / 2}px)"/></svg>`;
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}

type Brands = { brands?: { brand: string }[] };

/**
 * The glass of the menu bar. Browsers built on Chromium can bend what is behind an element, with an SVG filter as
 * large as the element. The others say they can, then show nothing, so they keep the blur of globals.css.
 */
export function GlassLens() {
  const glass = useRef<HTMLSpanElement>(null);
  const [size, setSize] = useState<{ width: number; height: number; radius: number }>();

  useEffect(() => {
    const { userAgentData } = navigator as Navigator & { userAgentData?: Brands };
    if (!userAgentData?.brands?.some(({ brand }) => brand === "Chromium")) return;
    const element = glass.current!;
    let timer = 0;
    const measure = () => {
      const { offsetWidth: width, offsetHeight: height } = element;
      if (width && height) setSize({ width, height, radius: parseFloat(getComputedStyle(element).borderTopLeftRadius) });
    };
    // Once it has its size: a new map for every step of the way would stutter.
    const observer = new ResizeObserver(() => {
      window.clearTimeout(timer);
      timer = window.setTimeout(measure, 80);
    });
    observer.observe(element);
    return () => {
      window.clearTimeout(timer);
      observer.disconnect();
    };
  }, []);

  return (
    <>
      <span ref={glass} aria-hidden className="glass" data-lens={size ? "" : undefined} />
      {size && (
        <svg aria-hidden width="0" height="0" className="absolute">
          <filter id="glass-lens" filterUnits="userSpaceOnUse" x="0" y="0" width={size.width} height={size.height} colorInterpolationFilters="sRGB">
            <feImage href={lensMap(size.width, size.height, size.radius)} x="0" y="0" width={size.width} height={size.height} preserveAspectRatio="none" result="map" />
            <feGaussianBlur in="SourceGraphic" stdDeviation="5" result="soft" />
            <feDisplacementMap in="soft" in2="map" scale={-BEND} xChannelSelector="R" yChannelSelector="B" result="bent" />
            <feColorMatrix in="bent" type="saturate" values="1.7" />
          </filter>
        </svg>
      )}
    </>
  );
}
