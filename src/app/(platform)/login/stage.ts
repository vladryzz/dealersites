import { notFound, redirect } from "next/navigation";
import { safeReturnPath } from "@/auth/return-path";
import { loginStage } from "@/auth/second-step";
import { currentUser, platformPath } from "@/auth/session";

export type StepProps = { searchParams: Promise<{ next?: string | string[] }> };

/** For the pages of the second step: where the visitor stands, or off to the page that fits. */
export async function stageFor(page: "code" | "setup", searchParams: StepProps["searchParams"]) {
  if ((await platformPath()) === null) notFound();
  const { next: asked } = await searchParams;
  const user = await currentUser();
  if (user) redirect(safeReturnPath(asked, user.role));
  const stage = await loginStage();
  if (!stage) redirect(`/login?again&next=${encodeURIComponent(typeof asked === "string" ? asked : "")}`);
  const next = safeReturnPath(asked, stage.user.role);
  const right = stage.name === "code" ? "code" : "setup";
  if (right !== page) redirect(`/login/${right}?next=${encodeURIComponent(next)}`);
  return { stage, next };
}
