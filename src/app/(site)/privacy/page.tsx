import type { Metadata } from "next";
import Link from "next/link";
import { PolicyPage } from "@/components/PolicyPage";
import { currentDealer } from "@/dealers";
import { fullAddress, telHref } from "@/dealers/format";

// DRAFT, OWNER AND ATTORNEY REVIEW: this must be approved before launch. Every sentence describes what the code does,
// or what docs/onboarding/checklist.md sets up (the kinds of companies, the one day of backups). If one of them
// changes, change it here. Sentences marked "LAWYER" are promises or legal statements, and are also asked about in
// docs/onboarding/lawyer-questions.md.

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
                if you gave one. We also store the vehicle you asked about and the details of a car you want to sell. The
                rest of a credit application is stored differently, as described below.
              </p>
              <p>
                To stop spam, we also store a code made from your internet address. The code doesn&apos;t show the
                address, and we delete it within 48 hours.
              </p>
              <p>
                Please do not put Social Security numbers or other sensitive details in a message. If we recognize a
                Social Security number or a date of birth in one, we remove it before we store the message, but we can
                miss one.
              </p>
            </>
          ),
        },
        {
          heading: "Who can see it",
          body: (
            <>
              <p>
                The people at {dealer.name} who have a login, and the dealership&apos;s DealerCenter system, which handles
                its inquiries. The company that runs this website for the dealership can also see everything you send,
                including credit applications.
              </p>
              <p>These kinds of companies store or carry the data for us:</p>
              <ul className="list-disc space-y-1 pl-5">
                <li>the company that hosts this website</li>
                <li>the company that runs its database</li>
                <li>the company that stores the photos or PDFs of IDs, which are encrypted before they get there</li>
                <li>the company that delivers our emails: the reply to you, and your request to the dealership and DealerCenter</li>
                <li>Anthropic, whose AI service Claude helps with our first reply</li>
              </ul>
            </>
          ),
        },
        {
          heading: "Our first reply is automated",
          body: (
            <>
              <p>
                It comes by email and is written with the help of an AI service, Anthropic&apos;s Claude. We send that
                service only your first name, your message, which form you sent, and either the car you asked about, with
                details such as its price, mileage, drivetrain, transmission, fuel and color, or the year, make, model and
                mileage of the car you are selling. The company that delivers our emails tells us if the reply
                didn&apos;t arrive or was marked as spam, and we store that with your form.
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
              We don&apos;t offer texts, and this website doesn&apos;t send any. See the <Link href="/texting-terms">texting terms</Link>.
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
                All of that, including the photo or PDF, is encrypted before it is stored. People at the dealership and at
                the company that runs this website can open it only after they sign in with a password and a second
                code that works once. We record who opened an application and when.
              </p>
              <p>
                If you choose one of our cars for your application, we store that choice with your request, like your name
                and not encrypted. Our emails and DealerCenter get only your name, email address and phone number, the
                car you chose, if any, and the fact that you applied. The AI service gets only your first name and that
                fact, not the car.{" "}
                {/* LAWYER: what the dealership does with an application, and on what ground. */}
                The dealership uses your application to check your credit and verify your employment with its lenders, as
                you authorize on the form.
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
          heading: "How long we keep it",
          body: (
            <>
              <p>
                The encrypted part of a credit application, with the photo or PDF, is deleted from this website after 90
                days. A backup of the database can hold the encrypted details for about one more day.
              </p>
              {/* LAWYER: whether ordinary requests need a limit. Today the code has none. */}
              <p>
                Everything else you send, including your name, email address and phone number, the fact that you applied
                and the car you chose for it, has no set time limit. We keep it until the dealership or you ask for it to
                be deleted.
              </p>
              <p>
                What the dealership has in its own emails, in DealerCenter or on paper is not covered by these limits.
              </p>
            </>
          ),
        },
        {
          heading: "Photos of cars",
          body: (
            <p>
              Our photos of cars come straight from the servers where the dealership&apos;s inventory system keeps them. Like
              any website, those servers can see your internet address when your browser loads a photo.
            </p>
          ),
        },
        {
          heading: "Ask us to delete your data",
          body: (
            <>
              {/* LAWYER: the promise itself, its exceptions, and how the dealership makes sure who is asking. */}
              <p>
                Call <a href={telHref(dealer.phone)}>{dealer.phone}</a> or visit us at {fullAddress(dealer)}, and tell us the
                name and email address you used. We may ask a question to make sure that it is you. We can delete a credit
                application before the 90 days are over, or everything you sent through this website. We may have to keep
                records that the law requires.
              </p>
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
