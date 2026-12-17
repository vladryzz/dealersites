import type { Metadata } from "next";
import Link from "next/link";
import { buttonClass } from "@/components/button";
import { currentDealer } from "@/dealers";

export async function generateMetadata(): Promise<Metadata> {
  const dealer = await currentDealer();
  return { title: "About us", description: dealer.about, alternates: { canonical: "/about" } };
}

export default async function AboutPage() {
  const dealer = await currentDealer();
  return (
    <div className="mx-auto grid max-w-7xl gap-x-16 gap-y-6 px-5 pt-8 pb-16 sm:px-8 xl:grid-cols-[5fr_7fr] lg:pt-12 lg:pb-24">
      <h1 className="text-[2.5rem] leading-[1.05] font-semibold tracking-[-0.03em] text-balance sm:text-[3.25rem] lg:text-6xl">
        {/* inline-block: the line breaks before the name rather than inside it. */}
        About <span className="inline-block">{dealer.name}</span>
      </h1>
      <div>
        <p className="text-lg leading-relaxed font-medium text-pretty whitespace-pre-line sm:text-3xl sm:leading-snug sm:tracking-tight">
          {dealer.about}
        </p>
        <div className="mt-8 flex flex-wrap gap-3">
          <Link href="/#cars" className={buttonClass("primary")}>
            See what is for sale
          </Link>
          <Link href="/visit" className={buttonClass("quiet")}>
            Hours and directions
          </Link>
        </div>
      </div>
    </div>
  );
}
