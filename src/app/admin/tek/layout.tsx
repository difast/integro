import type { ReactNode } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { tekRole } from "@/lib/tek/access";
import { tekConnection } from "@/lib/tek/db";
import { tekSections } from "@/lib/tek/model";
import { requireAdminPage } from "@/lib/admin/auth";

export const metadata: Metadata = { title:"ТЭК" };
export default async function TekLayout({ children }: { children:ReactNode }) {
  await requireAdminPage();
  const role = await tekRole();
  return <div className="container-page mt-5 lg:mt-7">
    <h1 className="crm-page-title">ТЭК</h1>
    {!role ? <p className="crm-panel mt-4 p-4">У вашей учётной записи нет доступа к проекту ТЭК.</p> :
      !tekConnection() ? <p className="crm-panel mt-4 p-4">Подключите отдельную базу PostgreSQL через TEK_DATABASE_URL. После подключения здесь появятся реестры ТЭК.</p> :
      <>
        <nav aria-label="Разделы ТЭК" className="mt-4 flex flex-wrap gap-2 border-b border-line pb-3">
          {Object.entries(tekSections).map(([key,label])=><Link key={key} href={key==="dashboard"?"/admin/tek":`/admin/tek/${key}`}
            className="inline-flex min-h-10 items-center rounded-md border border-line-strong bg-white px-3 py-2 font-medium hover:border-dark">{label}</Link>)}
        </nav>
        <div className="mt-4">{children}</div>
      </>}
  </div>;
}
