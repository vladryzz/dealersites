import { vehicleTitle } from "@/inventory/format";
import type { PublicVehicle } from "@/inventory/query";
import type { DealerConfig } from "./schema";

export type VideoSource = { src: string; type?: string };

/** The top of the home page. Without a video the still stays; without a still the area is black. */
export type HeroMedia = {
  still?: { src: string; alt: string };
  video?: VideoSource[];
  credit?: string;
};

const source = (src: string): VideoSource => {
  const ending = /\.(mp4|webm)(?:[?#]|$)/i.exec(src)?.[1].toLowerCase();
  return { src, type: ending && `video/${ending}` };
};

/**
 * For the owner's test copy only: an address in SAMPLE_HERO_VIDEO stands in for a video the dealer hasn't
 * sent yet (or several with spaces between them: the same video in other formats). Never in production, apart from the e2e run, which is a production build on our own computer.
 */
function sampleVideo(): HeroMedia | null {
  const { NODE_ENV, E2E_BUILD, VERCEL, SAMPLE_HERO_VIDEO, SAMPLE_HERO_STILL, SAMPLE_HERO_CREDIT } = process.env;
  if (VERCEL || (NODE_ENV === "production" && E2E_BUILD !== "1") || !SAMPLE_HERO_VIDEO) return null;
  return {
    video: SAMPLE_HERO_VIDEO.trim().split(/\s+/).map(source),
    credit: SAMPLE_HERO_CREDIT || "Sample video, not the dealer's own",
    ...(SAMPLE_HERO_STILL && { still: { src: SAMPLE_HERO_STILL, alt: "" } }),
  };
}

/** The dealer's video, or else the photo of the newest car that has one, or else nothing. `cars`: newest first. */
export function chooseHero(
  { heroVideo }: Pick<DealerConfig, "heroVideo">,
  cars: Pick<PublicVehicle, "year" | "make" | "model" | "trim" | "photos">[],
): HeroMedia {
  if (heroVideo) {
    const { mp4, webm, still, credit } = heroVideo;
    return {
      still: { src: still, alt: "" },
      // The browser takes the first it can play. A webm is smaller.
      video: [...(webm ? [{ src: webm, type: "video/webm" }] : []), { src: mp4, type: "video/mp4" }],
      ...(credit && { credit }),
    };
  }
  const car = cars.find(({ photos }) => photos.length > 0);
  return { ...(car && { still: { src: car.photos[0], alt: vehicleTitle(car) } }), ...sampleVideo() };
}
