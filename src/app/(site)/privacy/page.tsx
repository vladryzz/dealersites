import type { Metadata } from "next";
import Link from "next/link";
import { PolicyPage } from "@/components/PolicyPage";
import { currentDealer } from "@/dealers";
import { fullAddress, telHref } from "@/dealers/format";

// DRAFT, OWNER AND ATTORNEY REVIEW: this must be approved before launch. It describes what the site
// does or will do under the launch plan. If the code changes what is stored or shared, change it here.

export async function generateMetadata(): Promise<Metadata> {
  const dealer = await currentDealer();
  return {
    title: "Privacy",
    description: `What ${dealer.name} stores when you use this site, and who receives it.`,
    alternates: { canonical: "/privacy" },
  };
}

export default async function PrivacyPage() {
  const dealer = await currentDealer();
  return (
    <PolicyPage
      title="Privacy"
      intro={`What ${dealer.name} stores when you send us a form, and who receives it.`}
      sections={[
        {
          heading: "What we store",
          body: (
            <>
              <p>
                When you send a form, we store what you entered: your name, email address, message, and your phone number
                if you gave one. We also store the vehicle you asked about, the details of a car you want to sell, and
                whether you asked for texts.
              </p>
              <p>Please do not put Social Security numbers or other sensitive details in a message.</p>
            </>
          ),
        },
        {
          heading: "Who receives it",
          body: (
            <p>
              {dealer.name} and its DealerCenter system, which handles the dealership&apos;s inquiries. The company that
              runs this website for the dealership can also see it.
            </p>
          ),
        },
        {
          heading: "Our first reply is automated",
          body: (
            <p>
              It comes by email and is written with the help of an AI service, Anthropic&apos;s Claude. We send that
              service only your first name, your message, and the car you asked about or the year, make, model and
              mileage of the car you are selling. An email provider delivers the reply.
            </p>
          ),
        },
        {
          heading: "Texts",
          body: (
            <p>
              Texting is not active yet. If you ask for texts, we store that choice with your phone number. See the{" "}
              <Link href="/texting-terms">texting terms</Link>.
            </p>
          ),
        },
        {
          heading: "Credit applications",
          body: (
            <p>
              When this site offers a credit application, the application is stored encrypted and deleted after 90 days.
              That limit covers the application, not the contact details and messages described above.
            </p>
          ),
        },
        {
          heading: "Questions",
          body: (
            <p>
              Call <a href={telHref(dealer.phone)}>{dealer.phone}</a> or visit us at {fullAddress(dealer)}.
            </p>
          ),
        },
      ]}
    />
  );
}
