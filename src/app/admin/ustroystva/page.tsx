import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { currentAdminSession, getAdminAccount } from "@/lib/admin/auth";
import { listAdminDevices } from "@/lib/admin/session-store";
import { formatMoscowDateTime } from "@/lib/requests/csv";
import { buttonClass } from "@/components/ui/Button";
import { logout, logoutEverywhere, revokeAdminDeviceAction } from "../actions";

export const metadata: Metadata = { title: "Активные устройства" };

export default async function DevicesPage() {
  const [account, token] = await Promise.all([getAdminAccount(), currentAdminSession()]);
  if (!account || !token) redirect("/admin/vhod");
  const devices = await listAdminDevices(account, token);
  return <div className="container-page space-y-4 py-6">
    <h1 className="crm-page-title">Активные устройства</h1>
    <p className="text-sm text-muted">Здесь показаны входы в ваш аккаунт CRM. Время московское.</p>
    <ul aria-label="Устройства" className="crm-panel divide-y divide-line">
      {devices.map(device => <li key={device.id} className="flex flex-wrap items-center justify-between gap-4 p-4 sm:p-6">
        <div>
          <p className="font-semibold">{device.label ?? "Устройство до обновления"}{device.current && <span className="ml-2 text-sm text-muted">Это устройство</span>}</p>
          <p className="text-sm text-muted">Вход {formatMoscowDateTime(device.created)} · Активность {formatMoscowDateTime(device.lastSeen)}</p>
        </div>
        <form action={device.current ? logout : revokeAdminDeviceAction.bind(null, device.id)}>
          <button className={buttonClass("outline", "min-h-10")}>{device.current ? "Выйти" : "Завершить сессию"}</button>
        </form>
      </li>)}
    </ul>
    <form action={logoutEverywhere}>
      <button className={buttonClass("outline", "min-h-10")}>Выйти на всех устройствах</button>
    </form>
  </div>;
}
