import type { Metadata } from "next";
import { CallButton } from "@/components/CallButton";
import { SiteMessage } from "@/components/SiteMessage";
import { currentDealer } from "@/dealers";

export const metadata: Metadata = { title: "This vehicle is no longer listed" };

/** Mostly reached from old links and search results for cars that have sold. */
export default async function CarNotFound() {
  return (
    <SiteMessage title="This vehicle is no longer listed">
      <CallButton dealer={await currentDealer()} variant="quiet" />
    </SiteMessage>
  );
}
