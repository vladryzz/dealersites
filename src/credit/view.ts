"use server";

import { currentUser, type SessionUser } from "@/auth/session";
import { errorCode } from "./error-code";
import { openDetails, type OpenedDetails } from "./open";

export type ViewedDetails = OpenedDetails | { state: "signed-out" };

/** Opens the application of a lead, for the button on its page. Checks by itself who is asking. */
export async function viewCreditApp(leadId: string): Promise<ViewedDetails> {
  let user: SessionUser | null;
  try {
    user = await currentUser();
  } catch (error) {
    console.error("Credit application not opened", { code: errorCode(error) });
    return { state: "failed" };
  }
  return user ? openDetails(user, leadId) : { state: "signed-out" };
}
