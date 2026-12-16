import Link from "next/link";
import { startPage } from "@/auth/return-path";
import { currentUser } from "@/auth/session";
import { buttonClass } from "@/components/button";
import { PAGE_TITLE } from "@/components/portal/Shell";

/** The same for a lead that doesn't exist and for one that belongs to another dealer. */
export default async function PlatformNotFound() {
  // Without the database this page still works, and the login says what is wrong.
  const user = await currentUser().catch(() => null);
  return (
    <main className="mx-auto max-w-7xl px-5 py-20 sm:px-8 lg:py-32">
      <h1 className={PAGE_TITLE}>There is nothing at this address</h1>
      <p className="mt-3 text-ink-2">
        {user ? "The link may be old, or it belongs to another account." : "You may have to sign in first."}
      </p>
      <Link href={user ? startPage(user.role) : "/login"} prefetch={false} className={`${buttonClass("primary")} mt-8`}>
        {!user ? "Sign in" : user.role === "OWNER" ? "See all dealers" : "See your leads"}
      </Link>
    </main>
  );
}
