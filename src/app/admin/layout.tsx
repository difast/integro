import type { Metadata } from "next";
import type { ReactNode } from "react";
import Link from "next/link";
import { LogOut, MonitorSmartphone } from "lucide-react";
import { AdminMobileNav, AdminNav, AdminSectionName } from "@/components/admin/AdminNav";
import { SessionHeartbeat } from "@/components/admin/SessionHeartbeat";
import { NotificationBell } from "@/components/admin/notifications/NotificationBell";
import { LogoMark } from "@/components/ui/Logo";
import { getAdminAccount } from "@/lib/admin/auth";
import { logout } from "./actions";
import "./crm.css";

export const metadata: Metadata = {
  title: { default: "Заявки", template: "%s — CRM «Интегро»" },
  robots: { index: false, follow: false, nocache: true },
};

export const dynamic = "force-dynamic";

function CrmBrand() {
  return (
    <Link href="/admin" className="crm-brand" aria-label="Интегро CRM">
      <span className="crm-brand-mark"><LogoMark className="h-6 w-auto" light /></span>
      <span className="font-semibold leading-tight">Интегро <span className="crm-brand-caption">CRM</span></span>
    </Link>
  );
}

export default async function AdminLayout({ children }: { children: ReactNode }) {
  const account = await getAdminAccount();
  const signedIn = Boolean(account);
  const owner = account === "primary";

  return (
    <div className={signedIn ? "crm crm-shell" : "crm"}>
      {signedIn && <SessionHeartbeat />}
      {signedIn ? (
        <aside className="crm-sidebar hidden lg:flex">
          <CrmBrand />
          <AdminNav owner={owner} />
        </aside>
      ) : null}
      <div className="min-w-0">
        <header className="crm-topbar">
          <div className="crm-topbar-inner">
            {signedIn ? (
              <>
                <div className="flex min-w-0 items-center gap-3">
                  <AdminMobileNav owner={owner} />
                  <span className="truncate font-semibold text-ink"><AdminSectionName owner={owner} /></span>
                </div>
                <div className="flex shrink-0 items-center gap-2 sm:gap-3">
                  <NotificationBell />
                  <Link href="/admin/ustroystva" className="crm-icon-button" aria-label="Активные устройства">
                    <MonitorSmartphone aria-hidden="true" className="h-4 w-4" />
                    <span className="hidden sm:inline">Устройства</span>
                  </Link>
                  <form action={logout}>
                    <button type="submit" className="crm-icon-button crm-logout" aria-label="Выйти">
                      <LogOut aria-hidden="true" className="h-4 w-4" />
                      <span className="hidden sm:inline">Выйти</span>
                    </button>
                  </form>
                </div>
              </>
            ) : <CrmBrand />}
          </div>
        </header>
        <main id="main" className="pb-12 [&:has(>.finance-workspace)]:pb-2 sm:[&:has(>.finance-workspace)]:pb-4">
          {children}
        </main>
      </div>
    </div>
  );
}
