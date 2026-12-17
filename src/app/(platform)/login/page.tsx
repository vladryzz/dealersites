import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { safeReturnPath } from "@/auth/return-path";
import { currentUser, platformPath } from "@/auth/session";
import { LoginCard } from "@/components/portal/LoginCard";
import { LoginForm } from "@/components/portal/LoginForm";
import { TellOtherTabs } from "@/components/portal/PrivatePage";
import { PAGE_TITLE } from "@/components/portal/Shell";

export const metadata: Metadata = { title: "Sign in" };

type Props = { searchParams: Promise<{ next?: string | string[]; again?: string | string[] }> };

export default async function LoginPage({ searchParams }: Props) {
  if ((await platformPath()) === null) notFound();
  const { next, again } = await searchParams;
  const user = await currentUser();
  if (user) redirect(safeReturnPath(next, user.role));
  return (
    <LoginCard>
      <TellOtherTabs />
      <h1 className={PAGE_TITLE}>Sign in to your leads</h1>
      {again !== undefined && <p className="mt-3 text-ink-2">The last sign-in wasn&apos;t finished in time. Please start again.</p>}
      {/* Checked after the login, by the server. */}
      <LoginForm next={typeof next === "string" ? next : ""} />
      <p className="mt-5 text-ink-2">Forgot your password? The company that runs your website can set a new one.</p>
    </LoginCard>
  );
}
