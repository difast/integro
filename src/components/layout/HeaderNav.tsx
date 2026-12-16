"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useId, useRef, useState } from "react";
import { ChevronDown, Menu, X } from "lucide-react";
import type { NavItem } from "@/config/content";
import { RequestTrigger } from "@/components/request/RequestModal";
import { MessengerLinks, type MessengerItem } from "@/components/ui/MessengerLinks";

function isActive(pathname: string, href: string) {
  return pathname === href || pathname.startsWith(`${href}/`);
}

function ServiceLinks({ items, pathname, onNavigate }: { items: NavItem[]; pathname: string; onNavigate?: () => void }) {
  return (
    <ul>
      {items.map((item) => (
        <li key={item.href}>
          <Link
            href={item.href}
            aria-current={pathname === item.href ? "page" : undefined}
            onClick={onNavigate}
            className="flex min-h-11 items-center rounded-[var(--radius-control)] px-3 py-2 text-[0.9375rem] text-body hover:bg-mist hover:text-ink aria-[current=page]:font-medium aria-[current=page]:text-bronze-deep"
          >
            {item.label}
          </Link>
        </li>
      ))}
    </ul>
  );
}

export function DesktopNav({ items, serviceLinks }: { items: NavItem[]; serviceLinks: NavItem[] }) {
  const pathname = usePathname();
  const serviceMenu = useRef<HTMLDetailsElement>(null);

  return (
    <nav aria-label="Основная навигация" className="h-full">
      <ul className="flex h-full items-stretch gap-6 xl:gap-8">
        {items.map((item) => {
          const active = isActive(pathname, item.href);
          return (
            <li key={item.href} className="flex">
              <Link
                href={item.href}
                aria-current={pathname === item.href ? "page" : undefined}
                className={`relative flex items-center text-[0.9375rem] whitespace-nowrap transition-colors xl:text-[1rem] after:absolute after:inset-x-0 after:-bottom-px after:h-[2px] after:transition-colors ${
                  active ? "font-medium text-ink after:bg-bronze" : "text-body after:bg-transparent hover:text-ink hover:after:bg-line-strong"
                }`}
              >
                {item.label}
              </Link>
              {item.href === "/uslugi" ? (
                <details
                  ref={serviceMenu}
                  className="group relative h-full"
                  onBlur={(event) => {
                    if (!event.currentTarget.contains(event.relatedTarget)) event.currentTarget.open = false;
                  }}
                  onKeyDown={(event) => {
                    if (event.key === "Escape" && event.currentTarget.open) {
                      event.currentTarget.querySelector("summary")?.focus();
                      event.currentTarget.open = false;
                    }
                  }}
                >
                  <summary
                    aria-label="Категории услуг"
                    className="flex h-full w-8 cursor-pointer list-none items-center justify-center text-muted hover:text-ink [&::-webkit-details-marker]:hidden"
                  >
                    <ChevronDown aria-hidden="true" className="h-4 w-4 transition-transform group-open:rotate-180" />
                  </summary>
                  <div className="absolute top-full z-50 w-64 rounded-[var(--radius-control)] border border-line bg-white p-1 shadow-lg">
                    <ServiceLinks
                      items={serviceLinks}
                      pathname={pathname}
                      onNavigate={() => {
                        if (serviceMenu.current) {
                          serviceMenu.current.querySelector("summary")?.focus();
                          serviceMenu.current.open = false;
                        }
                      }}
                    />
                  </div>
                </details>
              ) : null}
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

type MobileMenuProps = {
  items: NavItem[];
  serviceLinks: NavItem[];
  audiences: NavItem[];
  phone: string | null;
  email: string | null;
  workingHours: string | null;
  messengers: MessengerItem[];
};

export function MobileMenu({ items, serviceLinks, audiences, phone, email, workingHours, messengers }: MobileMenuProps) {
  const [open, setOpen] = useState(false);
  const pathname = usePathname();
  const panelId = useId();

  // Закрываем меню при переходе на другую страницу.
  const [lastPath, setLastPath] = useState(pathname);
  if (lastPath !== pathname) {
    setLastPath(pathname);
    setOpen(false);
  }

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    const { overflow } = document.body.style;
    document.body.style.overflow = "hidden";
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = overflow;
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const linkClass =
    "flex items-center justify-between py-4 text-[1.125rem] font-medium text-ink aria-[current=page]:text-bronze-deep";

  return (
    <div className="lg:hidden">
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
        aria-controls={panelId}
        aria-label={open ? "Закрыть меню" : "Открыть меню"}
        className="inline-flex h-11 w-11 items-center justify-center rounded-[var(--radius-control)] border border-line-strong text-ink transition-colors hover:border-dark"
      >
        {open ? <X aria-hidden="true" className="h-5 w-5" /> : <Menu aria-hidden="true" className="h-5 w-5" />}
      </button>

      <div
        id={panelId}
        hidden={!open}
        className="fixed inset-x-0 top-16 bottom-0 z-40 overflow-y-auto border-t border-line bg-white"
      >
        <nav aria-label="Мобильная навигация" className="container-page py-4">
          <ul className="divide-y divide-line border-b border-line">
            <li>
              <Link href="/" aria-current={pathname === "/" ? "page" : undefined} className={linkClass}>
                Главная
              </Link>
            </li>
            {items.map((item) => (
              <li key={item.href}>
                <Link
                  href={item.href}
                  aria-current={pathname === item.href ? "page" : undefined}
                  className={linkClass}
                >
                  {item.label}
                </Link>
                {item.href === "/uslugi" ? (
                  <div className="-mt-2 mb-2 ml-1 border-l border-line pl-2">
                    <ServiceLinks items={serviceLinks} pathname={pathname} onNavigate={() => setOpen(false)} />
                  </div>
                ) : null}
              </li>
            ))}
          </ul>
          <p className="mt-6 text-[0.8125rem] font-medium text-muted">Услуги по типу заказчика</p>
          <ul className="mt-2 flex flex-wrap gap-2">
            {audiences.map((a) => (
              <li key={a.href}>
                <Link
                  href={a.href}
                  className="inline-flex rounded-full border border-line-strong px-3.5 py-2 text-[0.875rem] text-ink"
                >
                  {a.label}
                </Link>
              </li>
            ))}
          </ul>
          <div className="mt-8 space-y-4">
            <RequestTrigger
              href="/kontakty#zayavka"
              onOpen={() => setOpen(false)}
              className="flex min-h-12 w-full items-center justify-center rounded-[var(--radius-control)] bg-dark px-6 font-medium text-white hover:bg-dark-800"
            >
              Оставить заявку
            </RequestTrigger>
            {phone ? (
              <a href={`tel:${phone.replace(/[^\d+]/g, "")}`} className="block text-xl font-bold text-ink">
                {phone}
              </a>
            ) : null}
            {email ? (
              <a href={`mailto:${email}`} className="block text-ink underline decoration-bronze underline-offset-4">
                {email}
              </a>
            ) : null}
            <MessengerLinks placement="mobile_menu" items={messengers} />
            {workingHours ? <p className="text-[0.875rem] text-muted">{workingHours}</p> : null}
          </div>
        </nav>
      </div>
    </div>
  );
}
