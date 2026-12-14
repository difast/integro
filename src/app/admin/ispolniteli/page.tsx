import { randomUUID } from "node:crypto";
import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeft, ChevronRight, Plus, Search, UsersRound } from "lucide-react";
import { buttonClass } from "@/components/ui/Button";
import { requireAdminPage } from "@/lib/admin/auth";
import { describeDbError } from "@/lib/db";
import { contractorFields, contractorGroups, type Contractor } from "@/lib/contractors/fields";
import { CONTRACTORS_PAGE_SIZE, getContractor, listContractors } from "@/lib/contractors/repository";
import { isUuid } from "@/lib/requests/repository";
import { ContractorArchive, ContractorForm } from "./ContractorForm";

export const metadata: Metadata = { title: "Исполнители" };
const path = "/admin/ispolniteli";
const compact = "min-h-9 px-3 py-1.5 text-sm";
const field = "min-h-9 w-full min-w-0 rounded-[var(--radius-control)] border border-line-strong bg-white px-3 py-1.5 text-sm text-ink";

function ReadCard({ contractor }: { contractor: Contractor }) {
  return (
    <div className="grid min-w-0 gap-3 md:grid-cols-2">
      {contractorGroups.map((group, idx) => {
        const fields = group.fields.filter((key) => key !== "name" && contractor[key]);
        return (
          <section key={group.label} className={`crm-panel min-w-0 p-3 sm:p-4 ${idx === 2 ? "md:col-span-2" : ""}`}>
            <h2 className="font-semibold text-ink">{group.label}</h2>
            {fields.length ? (
              <dl className="mt-2 grid gap-2 sm:grid-cols-2">
                {fields.map((key) => (
                  <div key={key} className={`min-w-0 ${key === "notes" ? "sm:col-span-2" : ""}`}>
                    <dt className="text-xs font-medium text-muted">{contractorFields[key].label}</dt>
                    <dd className="whitespace-pre-wrap break-words text-sm text-ink">{contractor[key]}</dd>
                  </div>
                ))}
              </dl>
            ) : <p className="mt-1 text-sm text-muted">Сведения пока не заполнены.</p>}
          </section>
        );
      })}
    </div>
  );
}

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

export default async function ContractorsPage({ searchParams }: Props) {
  await requireAdminPage();
  const params = await searchParams;
  const q = typeof params.q === "string" ? params.q.trim().replace(/\0/g, "").slice(0, 160) : "";
  const archived = params.status === "archive";
  const page = typeof params.page === "string" && /^[1-9]\d{0,4}$/.test(params.page) ? Number(params.page) : 1;
  const mode = params.mode === "new" || params.mode === "edit" ? params.mode : null;
  const card = isUuid(params.card) ? params.card : null;
  const href = ({ archive = archived, p = page, id, edit }: { archive?: boolean; p?: number; id?: string; edit?: "new" | "edit" } = {}) => {
    const query = new URLSearchParams();
    if (archive) query.set("status", "archive");
    if (q) query.set("q", q);
    if (p > 1) query.set("page", String(p));
    if (id) query.set("card", id);
    if (edit) query.set("mode", edit);
    return query.size ? `${path}?${query}` : path;
  };
  let data;
  try {
    data = mode === "new" ? { contractor: null, list: [] }
      : card ? { contractor: await getContractor(card), list: [] }
      : { contractor: null, list: await listContractors(q, archived, page) };
  } catch (error) {
    console.error("[admin] failed to load contractors:", describeDbError(error));
  }

  return (
    <div className="container-page mt-5 lg:mt-7">
      {card || mode === "new" ? (
        <Link href={href({ archive: data?.contractor?.archived ?? archived })} className="mb-2 inline-flex items-center gap-1.5 text-sm font-medium text-bronze-deep hover:underline">
          <ArrowLeft size={16} aria-hidden="true" /> К списку исполнителей
        </Link>
      ) : null}
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <h1 className="crm-page-title break-words">{mode === "new" ? "Новый исполнитель" : mode === "edit" && data?.contractor ? "Редактирование исполнителя" : data?.contractor?.name ?? "Исполнители"}</h1>
          {mode === "edit" && data?.contractor ? <p className="mt-1 text-sm text-muted">{data.contractor.name}</p> : null}
          {data?.contractor?.archived && mode !== "edit" ? <p className="mt-1 text-sm font-medium text-muted">В архиве</p> : null}
        </div>
        {!card && !mode && data ? (
          <Link href={href({ edit: "new" })} className={buttonClass("primary", compact)}><Plus size={16} aria-hidden="true" /> Добавить исполнителя</Link>
        ) : null}
        {data?.contractor && mode !== "edit" ? (
          <div className="flex flex-wrap gap-2">
            <Link href={href({ id: data.contractor.id, edit: "edit" })} className={buttonClass("primary", compact)}>Редактировать</Link>
            <ContractorArchive key={data.contractor.version} contractor={data.contractor} />
          </div>
        ) : null}
      </div>

      {!data ? (
        <p role="alert" className="crm-panel border-l-[3px] border-danger p-4 text-sm text-danger">Не удалось загрузить справочник. Обновите страницу позже.</p>
      ) : mode === "new" ? (
        <ContractorForm id={randomUUID()} contractor={null} cancel={href()} />
      ) : card ? data.contractor ? (
        mode === "edit"
          ? <ContractorForm key={`${card}:${data.contractor.version}`} id={card} contractor={data.contractor} cancel={href({ id: card })} />
          : <ReadCard contractor={data.contractor} />
      ) : <p className="crm-panel p-4 text-sm text-muted">Карточка исполнителя не найдена.</p> : (
        <>
          <div className="crm-panel flex flex-wrap items-center justify-between gap-2 p-2.5">
            <nav aria-label="Статус исполнителей" className="flex gap-1">
              {[{ archive: false, title: "Активные" }, { archive: true, title: "Архив" }].map(({ archive, title }) => (
                <Link key={title} href={href({ archive, p: 1 })} aria-current={archive === archived ? "page" : undefined} className="rounded-md px-3 py-2 text-sm font-medium text-ink hover:bg-mist aria-[current=page]:bg-dark aria-[current=page]:text-white">{title}</Link>
              ))}
            </nav>
            <form action={path} method="get" className="flex min-w-0 flex-1 gap-1.5 sm:max-w-md" key={`${archived}:${q}`}>
              {archived ? <input type="hidden" name="status" value="archive" /> : null}
              <input type="search" name="q" aria-label="Поиск исполнителей" placeholder="ФИО, специализация, город или контакт" defaultValue={q} maxLength={160} className={field} />
              <button type="submit" aria-label="Найти" className={buttonClass("outline", "min-h-9 px-2.5 py-1.5")}><Search size={16} aria-hidden="true" /></button>
            </form>
          </div>

          {data.list.length ? (
            <ul aria-label="Список исполнителей" className="crm-panel mt-3 divide-y divide-line">
              {data.list.slice(0, CONTRACTORS_PAGE_SIZE).map((entry) => (
                <li key={entry.id}>
                  <Link href={href({ id: entry.id })} className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-2 gap-y-1 rounded-md px-3 py-2.5 hover:bg-mist sm:grid-cols-[minmax(0,1fr)_minmax(0,.7fr)_auto] sm:px-4">
                    <span className="min-w-0">
                      <span className="block break-words font-semibold text-ink">{entry.name}</span>
                      <span className="block break-words text-sm text-muted">{[entry.specialty, entry.city].filter(Boolean).join(" · ") || "Специализация не указана"}</span>
                    </span>
                    <span className="col-start-1 row-start-2 min-w-0 break-words text-sm text-muted sm:col-start-2 sm:row-start-1">{entry.phone || entry.email || entry.messenger || "Контакт не указан"}</span>
                    <ChevronRight size={17} aria-hidden="true" className="col-start-2 row-start-1 text-muted sm:col-start-3" />
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <div className="crm-panel mt-3 px-4 py-6 text-center text-sm text-muted">
              <UsersRound size={22} aria-hidden="true" className="mx-auto mb-2" />
              <p>{q ? "По этому запросу исполнители не найдены." : page > 1 ? "На этой странице пока пусто." : archived ? "В архиве пока нет карточек." : "Добавьте первого исполнителя в справочник."}</p>
            </div>
          )}
          {page > 1 || data.list.length > CONTRACTORS_PAGE_SIZE || q ? (
            <nav aria-label="Страницы исполнителей" className="mt-3 flex flex-wrap items-center gap-2">
              {q ? <Link className={buttonClass("outline", compact)} href={archived ? `${path}?status=archive` : path}>Сбросить поиск</Link> : null}
              {page > 1 ? <Link className={buttonClass("outline", compact)} href={href({ p: page - 1 })}>Назад</Link> : null}
              {data.list.length > CONTRACTORS_PAGE_SIZE ? <Link className={buttonClass("outline", compact)} href={href({ p: page + 1 })}>Дальше</Link> : null}
            </nav>
          ) : null}
        </>
      )}
    </div>
  );
}
