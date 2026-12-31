import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { listCampaigns } from "@/lib/marketing/campaign-repository";
import { requireAdminPage } from "@/lib/admin/auth";
import { manualChannels } from "@/lib/requests/funnel";
import { ManualRequestForm } from "@/components/admin/ManualRequestForm";

export const metadata: Metadata = { title: "Новая заявка" };

export default async function NewRequestPage({ searchParams }: {
  searchParams: Promise<{ campaign?: string | string[] }>;
}) {
  const owner = (await requireAdminPage()) === "primary";
  const campaigns = owner ? await listCampaigns().catch(() => []) : [];
  const { campaign: selected } = await searchParams;
  const campaign = campaigns.find(item => item.id === selected);
  return (
    <div className="container-page mt-8 max-w-3xl lg:mt-10">
      <Link href="/admin" className="inline-flex items-center gap-2 text-[0.9375rem] font-medium text-ink hover:text-bronze-deep">
        <ArrowLeft aria-hidden="true" className="h-4 w-4" />
        Все заявки
      </Link>
      <h1 className="mt-5 text-[2rem] leading-tight">Новая заявка</h1>
      <p className="mt-2 text-muted">
        Заполните то, что уже известно о клиенте. Остальные данные можно добавить позже.
      </p>
      <section className="mt-6 crm-panel p-5 sm:p-6">
        <ManualRequestForm channels={manualChannels.map(({ value, label }) => ({ value, label }))}
          campaigns={campaigns.map(({ id, title, platform }) => ({ id, title, platform }))}
          defaults={campaign ? { campaign: campaign.id, channel: campaign.platform === "avito" ? "avito" : undefined } : undefined} />
      </section>
    </div>
  );
}
