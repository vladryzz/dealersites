import type { Metadata } from "next";
import Link from "next/link";
import { PolicyPage } from "@/components/PolicyPage";
import { currentDealer } from "@/dealers";
import { telHref } from "@/dealers/format";

// DRAFT, OWNER AND ATTORNEY REVIEW: this must be approved before launch. No dealer can offer texts today: the config
// allows only `smsEnabled: false`. Before that changes, this page needs real terms (what somebody agrees to, that it is
// their choice, the cost, STOP and HELP) that match the consent labels, and a lawyer's approval of them.

export async function generateMetadata(): Promise<Metadata> {
  const dealer = await currentDealer();
  return {
    title: "Texting terms",
    description: `${dealer.name} doesn't offer texts. How we reply instead.`,
    alternates: { canonical: "/texting-terms" },
  };
}

export default async function TextingTermsPage() {
  const dealer = await currentDealer();
  return (
    <PolicyPage
      title="Texting terms"
      intro="We don't offer texts today."
      sections={[
        {
          heading: "What that means",
          body: (
            <p>
              This website doesn&apos;t send texts, and no form here asks you to agree to any. Our first reply comes by
              email. If you give us your phone number, the dealership can use it to call you about your request.
            </p>
          ),
        },
        {
          heading: "If that changes",
          body: (
            <p>
              {/* LAWYER: that nobody is texted on the strength of a form sent before then. */}
              We will explain here what you would agree to, what it can cost and how to stop it, and we will ask you first.
            </p>
          ),
        },
        {
          heading: "If you get a text in our name",
          body: (
            <p>
              It didn&apos;t come from this website. Don&apos;t open links in it, and call us at{" "}
              <a href={telHref(dealer.phone)}>{dealer.phone}</a>.
            </p>
          ),
        },
        {
          heading: "Your phone number",
          body: (
            <p>
              Our <Link href="/privacy">privacy page</Link> explains what we store and who can see it.
            </p>
          ),
        },
      ]}
    />
  );
}
