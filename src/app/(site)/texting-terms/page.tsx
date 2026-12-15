import type { Metadata } from "next";
import Link from "next/link";
import { REQUEST_CONSENT_LABEL, VEHICLE_CONSENT_LABEL } from "@/components/forms/consent";
import { PolicyPage } from "@/components/PolicyPage";
import { currentDealer } from "@/dealers";
import { telHref } from "@/dealers/format";

// DRAFT, OWNER AND ATTORNEY REVIEW: this must be approved before launch, and again before texting is
// turned on (`smsEnabled`). It must keep matching the consent labels.

export async function generateMetadata(): Promise<Metadata> {
  const dealer = await currentDealer();
  return {
    title: "Texting terms",
    description: `What you agree to when you ask ${dealer.name} for texts, and how to stop them.`,
    alternates: { canonical: "/texting-terms" },
  };
}

export default async function TextingTermsPage() {
  const dealer = await currentDealer();
  return (
    <PolicyPage
      title="Texting terms"
      intro="Texting is not active yet. For now, we reply by email."
      sections={[
        {
          heading: "What you agree to",
          body: (
            <>
              <p>Our forms have a box you can tick to ask for texts. For a vehicle that is for sale, it reads:</p>
              <p>&ldquo;{VEHICLE_CONSENT_LABEL}&rdquo;</p>
              <p>On our other forms, it reads:</p>
              <p>&ldquo;{REQUEST_CONSENT_LABEL}&rdquo;</p>
              <p>
                If you tick it and give a phone number, you agree that {dealer.name} may text that number about that
                vehicle or request once texting is active.
              </p>
            </>
          ),
        },
        {
          heading: "It is your choice",
          body: (
            <p>
              You do not have to agree to texts to buy a car or anything else from us. Leave the box empty and we&apos;ll
              reply by email.
            </p>
          ),
        },
        { heading: "Cost", body: <p>Message and data rates may apply. Your phone plan sets them.</p> },
        {
          heading: "Stop or get help",
          body: (
            <p>
              Reply STOP to any text to opt out. Reply HELP for help, or call{" "}
              <a href={telHref(dealer.phone)}>{dealer.phone}</a>.
            </p>
          ),
        },
        {
          heading: "Your phone number",
          body: (
            <p>
              Our <Link href="/privacy">privacy page</Link> explains what we store and who receives it.
            </p>
          ),
        },
      ]}
    />
  );
}
