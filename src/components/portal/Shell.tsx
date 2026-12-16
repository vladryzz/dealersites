import { LogOut } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { startPage } from "@/auth/return-path";
import type { SessionUser } from "@/auth/session";
import { allDealers } from "@/dealers";
import { PrivatePage } from "./PrivatePage";

/** Around every page that needs a login. The pages check the login themselves. */
export function Shell({ user, children }: { user: SessionUser; children: ReactNode }) {
  const dealer = allDealers().find(({ slug }) => slug === user.dealerSlug);
  return (
    <>
      <PrivatePage />
      <header className="border-b border-line">
        <div className="mx-auto flex h-16 max-w-7xl items-center justify-between gap-4 px-5 sm:px-8">
          <Link href={startPage(user.role)} prefetch={false} className="min-w-0 truncate text-lg font-semibold tracking-tight">
            {dealer?.name ?? "All dealers"}
          </Link>
          <div className="flex shrink-0 items-center gap-2">
            <span className="text-sm text-ink-2 max-sm:hidden">{user.email}</span>
            {/* A plain form: the browser loads a new page, and nothing of the old one stays. */}
            <form action="/logout" method="post">
              <button
                type="submit"
                className="-mr-3 inline-flex h-11 cursor-pointer items-center gap-2 rounded-lg px-3 font-medium text-ink-2 transition-colors hover:bg-well hover:text-ink motion-safe:active:scale-[.97]"
              >
                <LogOut aria-hidden className="size-4.5" strokeWidth={1.5} />
                Log out
              </button>
            </form>
          </div>
        </div>
      </header>
      <main className="mx-auto max-w-7xl px-5 pt-8 pb-16 sm:px-8 lg:pt-12 lg:pb-24">{children}</main>
    </>
  );
}

export const PAGE_TITLE = "text-[1.75rem] leading-[1.15] font-semibold tracking-[-0.02em] text-balance wrap-anywhere sm:text-[2rem]";
export const SECTION_TITLE = "text-lg font-semibold tracking-tight";
