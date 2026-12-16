import { notFound } from "next/navigation";

/** Addresses that don't exist get the 404 page of this part of the site, with its link. */
export default function UnknownPage() {
  notFound();
}
