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
                whether you asked for texts. The rest of a credit application is stored differently, as described below.
              </p>
              <p>
                To stop spam, we also store a code made from your internet address. The code doesn&apos;t show the
                address, and we delete it within 48 hours.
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
            <>
              <p>
                It comes by email and is written with the help of an AI service, Anthropic&apos;s Claude. We send that
                service only your first name, your message, and the car you asked about or the year, make, model and
                mileage of the car you are selling. An email provider delivers the reply.
                It tells us if the reply didn&apos;t arrive or was marked as spam, and we store that with your form.
              </p>
              <p>
                If a form looks like spam, or very many arrive at once, we store it for the dealership to look at and send
                no automated reply.
              </p>
            </>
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
            <>
              <p>
                If you apply for financing, we ask for your date of birth, address, work and income, down payment, and
                Social Security number. You can add your driver&apos;s license details, a photo or PDF of your ID, and a
                car you want to trade in. We also store the authorization you agreed to and when you agreed.
              </p>
              <p>
                All of that, including the photo or PDF, is encrypted before it is stored and deleted after 90 days. Your
                name, email address and phone number, and the fact that you applied, are stored like any other form: that
                encryption and that limit do not cover them.
              </p>
              <p>
                Our emails and DealerCenter get only your name, email address and phone number, and the fact that you
                applied. The AI service gets only your first name and that fact. The dealership uses your application to
                check your credit and verify your employment with its lenders, as you authorize on the form.
              </p>
              <p>
                A photo is redrawn before it is sent, without the place and other data a camera stores with it. A PDF is
                sent as it is.
              </p>
              <p>While you fill in the application, it stays in your browser&apos;s memory until you send it.</p>
            </>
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
