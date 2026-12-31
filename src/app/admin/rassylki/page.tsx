import { randomUUID } from "node:crypto";
import type { Metadata } from "next";
import Link from "next/link";
import { ContactRound, Mail, Search } from "lucide-react";
import { StatusBadge } from "@/components/admin/StatusBadge";
import { buttonClass } from "@/components/ui/Button";
import { requireAdminPage } from "@/lib/admin/auth";
import { isMailConfigured } from "@/lib/mail";
import { mailingAdminPath } from "@/lib/mailing/model";
import { contactsPageSize, countMailingAudience, listMailingContacts, listMailings } from "@/lib/mailing/repository";
import { formatMoscowDateTime } from "@/lib/requests/csv";
import { absoluteUrl, phoneHref } from "@/lib/site";
import { MailingComposer, RefreshMailings } from "./MailingComposer";

export const metadata: Metadata = { title: "Контакты и рассылки" };

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

export default async function MailingsPage({ searchParams }: Props) {
  await requireAdminPage();
  const params = await searchParams;
  const compose = params.view === "compose";
  const href = `${mailingAdminPath}?view=compose`;

  return <div className="container-page mt-5 space-y-5 pb-10 lg:mt-7">
    <header>
      <h1 className="crm-page-title">Контакты и рассылки</h1>
      <nav className="mt-3 flex flex-wrap gap-2" aria-label="Контакты и рассылки">
        <Link className={buttonClass(compose ? "outline" : "primary")} href={mailingAdminPath} aria-current={compose ? undefined : "page"}>
          <ContactRound size={17} aria-hidden="true" /> Контакты
        </Link>
        <Link className={buttonClass(compose ? "primary" : "outline")} href={href} aria-current={compose ? "page" : undefined}>
          <Mail size={17} aria-hidden="true" /> Рассылки
        </Link>
      </nav>
    </header>
    {compose ? <ComposePage queued={params.queued === "1"} /> : <ContactsPage params={params} />}
  </div>;
}

async function ContactsPage({ params }: { params: Awaited<Props["searchParams"]> }) {
  const search = typeof params.q === "string" ? params.q.replaceAll("\0", "").trim().slice(0, 100) : "";
  const page = typeof params.page === "string" && /^[1-9]\d{0,4}$/.test(params.page) ? Number(params.page) : 1;
  const data = await listMailingContacts(search, (page - 1) * contactsPageSize).catch(() => null);
  const href = (target: number) => `${mailingAdminPath}?${new URLSearchParams({ q: search, page: String(target) })}`;
  return <section className="crm-panel space-y-4 p-4 sm:p-6" aria-labelledby="mailing-contacts">
    <h2 className="crm-panel-heading" id="mailing-contacts">Контакты из заявок</h2>
    <form action={mailingAdminPath} className="flex flex-wrap items-end gap-2">
      <label className="min-w-0 flex-1 font-medium text-ink sm:max-w-md">Поиск по имени, email или телефону
        <input name="q" type="search" maxLength={100} defaultValue={search}
          className="mt-1.5 block min-h-12 w-full rounded-lg border border-line-strong bg-white px-3 text-base" />
      </label>
      <button className={buttonClass("outline")}><Search size={16} aria-hidden="true" /> Найти</button>
    </form>
    {!data ? <p role="alert">Контакты временно недоступны.</p> : data.contacts.length === 0 ? (
      <p className="text-muted">{search ? "Контакты по этому запросу не найдены." : "На этой странице пока нет контактов."}</p>
    ) : <table className="w-full table-fixed border-collapse text-left">
      <thead><tr className="border-b border-line text-muted">
        <th scope="col" className="w-[29%] py-2 pr-2">Имя</th>
        <th scope="col" className="w-[41%] py-2 pr-2">Email</th>
        <th scope="col" className="w-[30%] py-2">Телефон</th>
      </tr></thead>
      <tbody className="divide-y divide-line">
        {data.contacts.map(({ id, name, email, phone, emailUnavailable, noAnswer }) => <tr key={id}>
          <td className="break-words py-3 pr-2">
            <Link className="text-link" href={`/admin/zayavki/${id}`}>{name || "Открыть заявку"}</Link>
            {noAnswer && <span className="mt-1 block"><StatusBadge status="no_answer" /></span>}
          </td>
          <td className="break-all py-3 pr-2">{email ? <a className="text-link" href={`mailto:${email}`}>{email}</a> : emailUnavailable ? "Нет почты" : "—"}</td>
          <td className="break-words py-3">{phone ? <a className="text-link" href={phoneHref(phone)}>{phone}</a> : "—"}</td>
        </tr>)}
      </tbody>
    </table>}
    {(page > 1 || (data?.total ?? 0) > page * contactsPageSize) && <nav className="flex flex-wrap gap-2" aria-label="Страницы контактов">
      {page > 1 && <Link href={href(page - 1)} className={buttonClass("outline")}>Назад</Link>}
      {(data?.total ?? 0) > page * contactsPageSize && <Link href={href(page + 1)} className={buttonClass("outline")}>Дальше</Link>}
    </nav>}
  </section>;
}

async function ComposePage({ queued }: { queued: boolean }) {
  const data = await Promise.all([countMailingAudience(), listMailings()]).catch(() => null);
  if (!data) return <p className="crm-panel p-4" role="alert">Рассылки временно недоступны.</p>;
  const [audience, mailings] = data;
  const mailReady = isMailConfigured() && Boolean(absoluteUrl("/"));
  return <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
    <section className="crm-panel space-y-4 p-4 sm:p-6" aria-labelledby="mailing-compose">
      <h2 id="mailing-compose" className="crm-panel-heading">Новое письмо</h2>
      <p>Подтвердили подписку <strong className="tabular-nums">{audience}</strong></p>
      {queued && <p role="status" className="rounded-lg bg-mist px-3 py-2">Рассылка поставлена в очередь.</p>}
      {!mailReady && <p role="alert">Отправка почты пока недоступна.</p>}
      {audience === 0 && <p className="text-muted">Запуск станет доступен, когда кто-нибудь подтвердит подписку по email.</p>}
      <MailingComposer id={randomUUID()} audience={audience} mailReady={mailReady} />
    </section>
    <section className="crm-panel space-y-3 p-4 sm:p-6" aria-labelledby="mailing-history">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="mailing-history" className="crm-panel-heading">Последние рассылки</h2>
        <RefreshMailings />
      </div>
      {mailings.length ? <ul className="divide-y divide-line">
        {mailings.map(item => <li key={item.id} className="space-y-1 py-3">
          <p className="break-words font-semibold text-ink">{item.subject}</p>
          <p className="text-sm text-muted">{formatMoscowDateTime(item.created_at)}</p>
          <p className="text-sm tabular-nums">Принято почтовым сервером {item.accepted} из {item.total} · в очереди {item.waiting}</p>
          {(item.failed > 0 || item.skipped > 0 || item.unknown > 0) && <p className="text-sm tabular-nums text-muted">
            Ошибки {item.failed} · пропущено {item.skipped} · результат неизвестен {item.unknown}
          </p>}
        </li>)}
      </ul> : <p className="text-muted">Рассылок пока нет.</p>}
    </section>
  </div>;
}
