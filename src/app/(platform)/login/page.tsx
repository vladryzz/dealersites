import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { safeReturnPath } from "@/auth/return-path";
import { currentUser, platformPath } from "@/auth/session";
import { LoginForm } from "@/components/portal/LoginForm";
import { TellOtherTabs } from "@/components/portal/PrivatePage";
import { PAGE_TITLE } from "@/components/portal/Shell";

export const metadata: Metadata = { title: "Sign in" };

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ next?: string | string[] }> }) {
  if ((await platformPath()) === null) notFound();
  const { next } = await searchParams;
  const user = await currentUser();
  if (user) redirect(safeReturnPath(next, user.role));
  return (
    <main className="mx-auto max-w-md px-5 pt-12 pb-16 sm:pt-[18vh]">
      <TellOtherTabs />
      <div className="sm:rounded-xl sm:border sm:border-line sm:bg-surface sm:p-8">
        <h1 className={PAGE_TITLE}>Sign in to your leads</h1>
        {/* Checked after the login, by the server. */}
        <LoginForm next={typeof next === "string" ? next : ""} />
        <p className="mt-5 text-ink-2">Forgot your password? The company that runs your website can set a new one.</p>
      </div>
    </main>
  );
}
