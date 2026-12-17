import type { Metadata } from "next";
import { PAGE_TITLE } from "@/components/portal/Shell";
import { CodeForm } from "@/components/portal/CodeForm";
import { LoginCard } from "@/components/portal/LoginCard";
import { stageFor, type StepProps } from "../stage";

export const metadata: Metadata = { title: "Enter your code" };

export default async function CodePage({ searchParams }: StepProps) {
  const { next } = await stageFor("code", searchParams);
  return (
    <LoginCard>
      <h1 className={PAGE_TITLE}>Enter your code</h1>
      <p className="mt-3 text-pretty text-ink-2">Open the authenticator app on your phone. It shows six digits for “Dealer portal”.</p>
      <CodeForm next={next} />
      <p className="mt-5 text-pretty text-ink-2">No phone and no recovery code? The company that runs your website can let you set up a new app.</p>
    </LoginCard>
  );
}
