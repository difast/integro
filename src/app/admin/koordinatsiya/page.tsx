import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { Metadata } from "next";
import Link from "next/link";
import { Marked, Renderer } from "marked";
import { requireAdminPage } from "@/lib/admin/auth";

export const metadata: Metadata = { title: "Координация" };

const markdown = new Marked({
  renderer: {
    html: () => "",
    table(token) {
      return `<div class="overflow-x-auto" role="region" aria-label="Таблица регламента" tabindex="0">${Renderer.prototype.table.call(this, token)}</div>`;
    },
  },
});

async function readRegulation() {
  const source = await readFile(join(process.cwd(), "docs", "integro_order_coordination.md"), "utf8");
  const [body = ""] = source.split(/^## Приложение\./m, 1);
  const document = body.replace(/\r\n/g, "\n").trimEnd().replace(/\n---$/, "");
  const headings = [...document.matchAll(/^## (\d{1,2})\. ([^\n]+)$/gm)];
  const [title = "", version = ""] = document.slice(0, headings[0]?.index).split("\n").filter(Boolean);
  return {
    title: title.replace(/^# /, ""),
    version: version.replace("Проект для утверждения руководителем", "Утверждён владельцем"),
    sections: headings.map((heading, index) => ({
      id: `section-${heading[1]}`,
      title: `${heading[1]}. ${heading[2]}`,
      html: markdown.parse(document.slice(heading.index + heading[0].length, headings[index + 1]?.index).trim(), { async: false }),
    })),
  };
}

export default async function CoordinationPage() {
  await requireAdminPage();
  const { title, version, sections } = await readRegulation();

  return (
    <div className="container-page space-y-4 py-8">
      <h1 className="crm-page-title">Координация</h1>
      <div className="grid items-start gap-4 lg:grid-cols-[15rem_minmax(0,1fr)]">
        <aside className="crm-panel min-w-0 space-y-4 p-4">
          <nav aria-label="Содержание регламента">
            <h2 className="crm-panel-heading">Содержание</h2>
            <ol className="mt-3 space-y-2 text-sm">
              {sections.map(section => (
                <li key={section.id}><a href={`#${section.id}`} className="text-link">{section.title}</a></li>
              ))}
            </ol>
          </nav>
          <nav aria-label="Работа с заказами" className="flex flex-wrap gap-x-4 gap-y-2 border-t border-line pt-4 text-sm lg:flex-col">
            <Link href="/admin/otdel-prodazh" className="text-link">Сделки и передача заказов</Link>
            <Link href="/admin/ispolniteli" className="text-link">База исполнителей</Link>
          </nav>
        </aside>

        <article aria-labelledby="coordination-regulation" className="crm-panel min-w-0 p-4 sm:p-6">
          <header className="space-y-2">
            <h2 id="coordination-regulation" className="text-xl font-semibold text-ink">{title}</h2>
            <p className="text-sm text-muted">{version}</p>
          </header>
          {sections.map(section => (
            <section key={section.id} aria-labelledby={section.id} className="mt-8 border-t border-line pt-5">
              <h3 id={section.id} className="scroll-mt-20 text-lg font-semibold text-ink">{section.title}</h3>
              <div className="article-body mt-3 max-w-none [&_li:has(>input)]:before:hidden [&_table]:table" dangerouslySetInnerHTML={{ __html: section.html }} />
            </section>
          ))}
        </article>
      </div>
    </div>
  );
}
