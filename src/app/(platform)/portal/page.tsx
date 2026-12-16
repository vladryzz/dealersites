import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { requireUser } from "@/auth/session";
import { LeadList } from "@/components/portal/LeadList";
import { PAGE_TITLE, Shell } from "@/components/portal/Shell";
import { allDealers } from "@/dealers";
import { listLeads } from "@/portal/leads";

export const metadata: Metadata = { title: "Leads" };

type Props = { searchParams: Promise<{ before?: string }> };

export default async function PortalPage({ searchParams }: Props) {
  const user = await requireUser();
  if (user.role === "OWNER") redirect("/admin");
  const dealer = allDealers().find(({ slug }) => slug === user.dealerSlug);
  const { before } = await searchParams;
  const list = await listLeads(user, { before });
  if (!dealer || !list) notFound();
  return (
    <Shell user={user}>
      <h1 className={PAGE_TITLE}>Leads</h1>
      <div className="mt-6">
        <LeadList {...list} isFirstPage={before === undefined} dealer={dealer} path="/portal" />
      </div>
    </Shell>
  );
}
