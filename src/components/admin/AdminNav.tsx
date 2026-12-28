"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef } from "react";
import {
  Bell, BriefcaseBusiness, ChartNoAxesCombined, ChevronRight, ClipboardCheck, ClipboardList, ExternalLink, Wallet,
  CalendarDays, Files, Mail, Megaphone, Menu, MessageCircle, MessagesSquare, MousePointer2, Settings, UsersRound,
} from "lucide-react";
import { isOwnerAdminSection } from "@/lib/admin/access";
import { taxPath } from "@/lib/tax-calendar/model";

const groups = [
  { title: "Работа с клиентами", items: [
    { href: "/admin", label: "Заявки", icon: ClipboardList },
    { href: "/admin/obrashcheniya", label: "Обращения", icon: MessagesSquare },
    { href: "/admin/veb-chat", label: "Веб-чат", icon: MessageCircle },
    { href: "/admin/rassylki", label: "Контакты и рассылки", icon: Mail },
  ] },
  { title: "Продажи и отчёты", items: [
    { href: "/admin/otdel-prodazh", label: "Отдел продаж", icon: BriefcaseBusiness },
    { href: "/admin/koordinatsiya", label: "Координация", icon: ClipboardCheck },
    { href: "/admin/plan-prodazh", label: "Финансы", icon: Wallet },
    { href: taxPath, label: "Налоги и отчётность", icon: CalendarDays },
    { href: "/admin/analitika", label: "Аналитика", icon: ChartNoAxesCombined },
    { href: "/admin/statistika", label: "Переходы", icon: MousePointer2 },
    { href: "/admin/marketing", label: "Маркетинг", icon: Megaphone },
  ] },
  { title: "Администрирование", items: [
    { href: "/admin/dokumenty", label: "Документы", icon: Files },
    { href: "/admin/ispolniteli", label: "Исполнители", icon: UsersRound },
    { href: "/admin/uvedomleniya", label: "Уведомления", icon: Bell },
    { href: "/admin/sistema", label: "Система", icon: Settings },
  ] },
];

function isActive(pathname: string, href: string) {
  if (href === "/admin") return pathname === href || pathname.startsWith("/admin/zayavki/");
  const legacyMax = href === "/admin/obrashcheniya" && (pathname === "/admin/max" || pathname.startsWith("/admin/max/"));
  return pathname === href || pathname.startsWith(`${href}/`) || legacyMax;
}

export function AdminSectionName({ owner }: { owner: boolean }) {
  const pathname = usePathname();
  const section = groups.flatMap((group) => group.items).find(({ href }) => (owner || !isOwnerAdminSection(href)) && isActive(pathname, href));
  return section?.label ?? "CRM";
}

export function AdminNav({ owner, onNavigate }: { owner: boolean; onNavigate?: () => void }) {
  const pathname = usePathname();

  return (
    <nav aria-label="Разделы панели" className="crm-nav">
      {groups.map((group) => {
        const visibleItems = group.items.filter(({ href }) => owner || !isOwnerAdminSection(href));
        if (!visibleItems.length) return null;
        return (
          <div key={group.title} className="crm-nav-group">
            <p className="crm-nav-title">{group.title}</p>
            <ul className="space-y-1">
              {visibleItems.map(({ href, label, icon: Icon }) => {
                const active = isActive(pathname, href);
                return (
                  <li key={href}>
                    <Link href={href} onClick={onNavigate} aria-current={active ? "page" : undefined} className="crm-nav-link">
                      <Icon aria-hidden="true" className="h-[17px] w-[17px] shrink-0" />
                      <span>{label}</span>
                      {active ? <ChevronRight aria-hidden="true" className="ml-auto h-4 w-4 shrink-0" /> : null}
                    </Link>
                  </li>
                );
              })}
            </ul>
          </div>
        );
      })}
      <Link href="/" target="_blank" rel="noopener noreferrer" className="crm-nav-link crm-nav-site" onClick={onNavigate}>
        <ExternalLink aria-hidden="true" className="h-[17px] w-[17px] shrink-0" />
        На сайт
      </Link>
    </nav>
  );
}

export function AdminMobileNav({ owner }: { owner: boolean }) {
  const menu = useRef<HTMLDetailsElement>(null);

  function closeMenu() {
    if (menu.current) menu.current.open = false;
  }

  useEffect(() => {
    function onPointerDown(event: PointerEvent) {
      const details = menu.current;
      if (details?.open && event.target instanceof Node && !details.contains(event.target)) {
        closeMenu();
      }
    }
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, []);

  return (
    <details
      ref={menu}
      className="crm-mobile-nav lg:hidden"
      onBlur={(event) => {
        if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) closeMenu();
      }}
      onKeyDown={(event) => {
        if (event.key === "Escape" && event.currentTarget.open) {
          event.preventDefault();
          closeMenu();
          event.currentTarget.querySelector("summary")?.focus();
        }
      }}
    >
      <summary className="crm-icon-button" aria-label="Меню CRM">
        <Menu aria-hidden="true" className="h-5 w-5" />
      </summary>
      <AdminNav owner={owner} onNavigate={closeMenu} />
    </details>
  );
}
