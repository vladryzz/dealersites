"use client";

import { Play } from "lucide-react";
import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import type { HeroMedia } from "@/dealers/hero";
import { type Connection, mayStartByItself } from "./hero-start";

/** Once the page and everything on it has loaded, so the video never slows that down. Returns how to call it off. */
function afterLoad(run: () => void): () => void {
  if (document.readyState === "complete") {
    run();
    return () => {};
  }
  window.addEventListener("load", run, { once: true });
  return () => window.removeEventListener("load", run);
}

/**
 * The picture at the top of the home page with the words (`children`) on it. The still comes with the page. A video
 * loads after it, and only where mayStartByItself() says so or somebody presses the button. If it can't play, the
 * still stays and nothing is said.
 */
export function HeroStage({ still, video, children }: Pick<HeroMedia, "still" | "video"> & { children: ReactNode }) {
  const stage = useRef<HTMLElement>(null);
  const player = useRef<HTMLVideoElement>(null);
  /** What the visitor wants: the video also stops when it is out of sight, and then goes on by itself. */
  const isWanted = useRef(false);

  const [isStillBroken, setIsStillBroken] = useState(false);
  const [isReady, setIsReady] = useState(false); // the script runs, so the button works
  const [isLoaded, setIsLoaded] = useState(false); // the video is in the page
  const [isSeen, setIsSeen] = useState(false); // and has shown its first picture
  const [isPlaying, setIsPlaying] = useState(false);
  const [isBroken, setIsBroken] = useState(false);

  const hasVideo = video !== undefined;

  // A phone that saves power refuses. Then the button says "Play video".
  const play = () => void player.current?.play().catch(() => {});

  useEffect(() => {
    if (!hasVideo) return;
    setIsReady(true);
    const { connection } = navigator as Navigator & { connection?: Connection };
    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    let isPageLoaded = false;
    let isInView = false;
    const update = () => {
      if (!isInView) player.current?.pause();
      else if (isPageLoaded && isWanted.current) {
        setIsLoaded(true);
        play();
      }
    };
    isWanted.current = mayStartByItself({ reducedMotion, connection });
    const stopWaiting = afterLoad(() => {
      isPageLoaded = true;
      update();
    });
    // What is under the header, or only touches it as after a tap on "Cars", is out of sight.
    const header = document.querySelector<HTMLElement>(".site-header")?.offsetHeight ?? 0;
    const observer = new IntersectionObserver(
      (entries) => {
        isInView = entries.at(-1)!.isIntersecting;
        update();
      },
      { rootMargin: `-${header + 8}px 0px 0px` },
    );
    observer.observe(stage.current!);
    return () => {
      stopWaiting();
      observer.disconnect();
    };
  }, [hasVideo]);

  // The video was just put into the page, by the effect above or by the button.
  useEffect(() => {
    if (isLoaded) play();
  }, [isLoaded]);

  const toggle = () => {
    isWanted.current = !isPlaying;
    if (isPlaying) player.current?.pause();
    else {
      setIsLoaded(true);
      play();
    }
  };

  // The still can fail before React attaches onError, so also check when the element mounts.
  const checkStill = useCallback((img: HTMLImageElement | null) => {
    if (img?.complete && img.naturalWidth === 0) setIsStillBroken(true);
  }, []);

  const hasPicture = still !== undefined || hasVideo;
  return (
    <section
      ref={stage}
      data-hero
      className={`relative isolate flex flex-col justify-end overflow-hidden bg-black text-white [--ring:#fff] ${
        hasPicture ? "min-h-[max(35rem,88svh)] sm:min-h-[max(37.5rem,min(51.25rem,88svh))] short:min-h-[88svh]" : "min-h-[28rem] sm:min-h-[32rem] short:min-h-0"
      }`}
    >
      {still && !isStillBroken && (
        // eslint-disable-next-line @next/next/no-img-element -- it may be a photo from the feed, see VehiclePhoto
        <img
          ref={checkStill}
          src={still.src}
          alt={still.alt}
          fetchPriority="high"
          referrerPolicy="no-referrer"
          onError={() => setIsStillBroken(true)}
          className="hero-picture"
        />
      )}
      {video && isLoaded && !isBroken && (
        <video
          ref={player}
          muted
          loop
          playsInline
          preload="auto"
          aria-hidden
          tabIndex={-1}
          disablePictureInPicture
          disableRemotePlayback
          onPlaying={() => setIsSeen(true)}
          onPlay={() => setIsPlaying(true)}
          onPause={() => setIsPlaying(false)}
          // React also calls this for a <source> that can't play. The browser then tries the next, so only the last one ends it.
          onError={({ target, currentTarget }) => {
            if (target === currentTarget || target === currentTarget.lastElementChild) setIsBroken(true);
          }}
          className={`hero-picture video-in ${isSeen ? "" : "opacity-0"}`}
        >
          {video.map(({ src, type }) => (
            <source key={src} src={src} type={type} />
          ))}
        </video>
      )}
      {hasPicture && <div className="hero-veil" />}
      <div className={`relative z-0 pt-[calc(var(--header)+2rem)] short:pt-[calc(var(--header)+1rem)] ${hasPicture ? "hero-words" : ""}`}>
        <div className="mx-auto grid w-full max-w-7xl grid-cols-[1fr_auto] px-5 pb-7 sm:px-8 sm:pb-12 short:pb-5">
          {children}
          {isReady && !isBroken && (
            <button
              type="button"
              aria-label={isPlaying ? "Pause video" : "Play video"}
              onClick={toggle}
              className="ml-4 grid size-11 cursor-pointer place-items-center self-end rounded-full border border-white/60 bg-black/45 transition hover:bg-black motion-safe:active:scale-95 max-sm:col-start-2 max-sm:row-start-1 max-sm:mb-1 sm:mb-2 sm:size-12"
            >
              {isPlaying ? (
                <svg aria-hidden viewBox="0 0 24 24" className="size-5 fill-none stroke-current stroke-[1.5] [stroke-linecap:round]">
                  <path d="M9 6v12M15 6v12" />
                </svg>
              ) : (
                <Play aria-hidden className="size-5" strokeWidth={1.5} />
              )}
            </button>
          )}
        </div>
      </div>
    </section>
  );
}
