import Link from "next/link";

/** Mostly reached from old links and search results for cars that have sold. */
export default function CarNotFound() {
  return (
    <div className="mx-auto max-w-7xl px-5 py-20 sm:px-8 lg:py-32">
      <h1 className="text-3xl font-semibold tracking-tight">This vehicle is no longer listed</h1>
      <Link
        href="/#cars"
        className="mt-8 inline-flex h-12 items-center rounded-[10px] bg-accent px-5 font-semibold text-accent-ink transition hover:opacity-90 motion-safe:active:scale-[.97]"
      >
        See what is for sale
      </Link>
    </div>
  );
}
