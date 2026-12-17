"use server";

import { currentUser, type SessionUser } from "@/auth/session";
import { errorCode } from "./error-code";
import { openDetails, openSsn, type OpenedDetails, type OpenedSsn } from "./open";

type SignedOut = { state: "signed-out" };

/** Opens the application of a lead, for the button on its page: all but the first digits of the Social Security number. */
export const viewCreditApp = async (leadId: string): Promise<OpenedDetails | SignedOut> => view((user) => openDetails(user, leadId));

/** The whole number, for the button beside its last four digits. Recorded as an opening of its own. */
export const viewSsn = async (leadId: string): Promise<OpenedSsn | SignedOut> => view((user) => openSsn(user, leadId));

/** Checks by itself who is asking: an action can be called from anywhere. */
async function view<T>(open: (user: SessionUser) => Promise<T>): Promise<T | SignedOut | { state: "failed" }> {
  let user: SessionUser | null;
  try {
    user = await currentUser();
  } catch (error) {
    console.error("Credit application not opened", { code: errorCode(error) });
    return { state: "failed" };
  }
  return user ? open(user) : { state: "signed-out" };
}
