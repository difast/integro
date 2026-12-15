import type { Metadata } from "next";
import { Download, ExternalLink, FileText } from "lucide-react";
import { DocumentLinkForm } from "@/components/admin/DocumentLinkForm";
import { buttonClass } from "@/components/ui/Button";
import { requireAdminPage } from "@/lib/admin/auth";
import { listDocumentLinks } from "@/lib/admin/document-links";

export const metadata: Metadata = { title: "Документы" };

export default async function DocumentsPage() {
  await requireAdminPage();
  const documents = await listDocumentLinks();

  return (
    <div className="container-page space-y-4 py-8">
      <header>
        <h1 className="crm-page-title">Документы</h1>
        <p className="mt-2 text-sm text-muted">Шаблоны юридических документов на Яндекс Диске</p>
      </header>

      <ul className="grid items-start gap-4 lg:grid-cols-2" aria-label="Шаблоны документов">
        {documents.map((document) => (
          <li className="crm-panel min-w-0 space-y-4 p-4 sm:p-5" key={document.id}>
            <h2 className="crm-panel-heading flex items-center gap-2 break-all">
              <FileText className="h-5 w-5 shrink-0" aria-hidden="true" />
              {document.title}
            </h2>
            {document.url ? (
              <div className="flex flex-wrap gap-2">
                <a href={document.url} target="_blank" rel="noopener noreferrer" className={buttonClass("outline")}>
                  <ExternalLink aria-hidden="true" size={17} /> Просмотреть
                </a>
                <a href={`/admin/dokumenty/${encodeURIComponent(document.id)}/skachat`} target="_blank" rel="noopener noreferrer" className={buttonClass("primary")}>
                  <Download aria-hidden="true" size={17} /> Скачать
                </a>
              </div>
            ) : <p className="text-sm text-muted">Добавьте ссылку на файл, чтобы открыть и скачать шаблон.</p>}
            <details className="border-t border-line pt-3">
              <summary className="cursor-pointer text-sm font-medium text-ink">{document.url ? "Изменить документ" : "Привязать файл"}</summary>
              <div className="mt-3">
                <DocumentLinkForm document={document} />
              </div>
            </details>
          </li>
        ))}
      </ul>

      <details className="crm-panel p-4 sm:p-5">
        <summary className="crm-panel-heading cursor-pointer">Добавить шаблон</summary>
        <div className="mt-3 max-w-lg space-y-3">
          <p className="text-sm text-muted">Вставьте ссылку именно на файл. Доступ менеджеров задаётся на Яндекс Диске.</p>
          <DocumentLinkForm />
        </div>
      </details>
    </div>
  );
}
