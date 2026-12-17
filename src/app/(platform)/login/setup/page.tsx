import type { Metadata } from "next";
import { setupUri } from "@/auth/totp";
import { LoginCard } from "@/components/portal/LoginCard";
import { QrCode } from "@/components/portal/QrCode";
import { SetupForm } from "@/components/portal/SetupForm";
import { stageFor, type StepProps } from "../stage";

export const metadata: Metadata = { title: "Set up your second step" };

export default async function SetupPage({ searchParams }: StepProps) {
  const { stage, next } = await stageFor("setup", searchParams);
  const uri = stage.name === "setup" ? setupUri(stage.secret, stage.user.email) : null;
  return (
    <LoginCard>
      <SetupForm next={next} app={uri && stage.name === "setup" ? { secret: stage.secret, uri, qrCode: <QrCode text={uri} /> } : null} />
    </LoginCard>
  );
}
