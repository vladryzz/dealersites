import Link from "next/link";
import { buttonClass } from "@/components/button";
import { PAGE_TITLE } from "@/components/portal/Shell";

/** The same for a lead that doesn't exist and for one that belongs to another dealer. */
export default function PlatformNotFound() {
  return (
    <main className="mx-auto max-w-7xl px-5 py-20 sm:px-8 lg:py-32">
      <h1 className={PAGE_TITLE}>There is nothing at this address</h1>
      <p className="mt-3 text-ink-2">Check that you are signed in with the right account.</p>
      <Link href="/login" prefetch={false} className={`${buttonClass("primary")} mt-8`}>
        Go to your leads
      </Link>
    </main>
  );
}
