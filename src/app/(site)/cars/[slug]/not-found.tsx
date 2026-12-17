import Link from "next/link";
import { buttonClass } from "@/components/button";

/** Mostly reached from old links and search results for cars that have sold. */
export default function CarNotFound() {
  return (
    <div className="mx-auto max-w-7xl px-5 py-20 sm:px-8 lg:py-32">
      <h1 className="text-3xl font-semibold tracking-tight">This vehicle is no longer listed</h1>
      <Link
        href="/#cars"
        className={`${buttonClass("primary")} mt-8`}
      >
        See what is for sale
      </Link>
    </div>
  );
}
