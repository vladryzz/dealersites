import type { Metadata } from "next";
import { notFound } from "next/navigation";

export const metadata: Metadata = { title: "Page not found" };

/** Any other address on a dealer's site, so that its 404 page has the site's header, phone number and links. */
export default function UnknownPage() {
  notFound();
}
