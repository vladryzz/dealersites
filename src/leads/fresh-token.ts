"use server";

import { currentDealer } from "@/dealers";
import { formToken } from "./bot-check";

/** A new token for a page that comes back or stayed open for long. */
export async function freshFormToken(): Promise<string> {
  return formToken((await currentDealer()).slug);
}
