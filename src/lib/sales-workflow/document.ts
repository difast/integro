import "server-only";
import { readFile } from "node:fs/promises";
import { join } from "node:path";

export const proposalIds = ["КП-01", "КП-02", "КП-03", "КП-04"] as const;
export type ProposalId = typeof proposalIds[number];

export function isProposalId(value: unknown): value is ProposalId {
  return typeof value === "string" && (proposalIds as readonly string[]).includes(value);
}

export async function getSalesDocument() {
  const text = await readFile(join(process.cwd(), "docs", "integro_sales_regulation.md"), "utf8");
  const beforeSpec = text.split(/^## 11\./m)[0]!;
  const scripts = beforeSpec.split(/^## 6\. .*\n/m)[1]!.split(/^## 7\./m)[0]!.split(/^### /m).slice(1).map(section => {
    const end = section.indexOf("\n");
    return { title: section.slice(0, end).trim(), text: section.slice(end).trim() };
  });
  const commercial = beforeSpec.split(/^## 7\./m)[1]!.split(/^## 8\./m)[0]!;
  const templates = commercial.split(/^### Шаблон /m).slice(1).map(section => {
    const end = section.indexOf("\n");
    const id = section.slice(0, 5) as ProposalId;
    let text = section.slice(end).split(/^### /m)[0]!.trim();
    if (id === "КП-02") {
      text = text.replace(/\| \[([12])\] \| \[описание\] \| \[срок\] \| \[сумма\] \|/g,
        (_, stage: string) => `| ${stage} | [описание этапа ${stage}] | [срок этапа ${stage}] | [сумма этапа ${stage}] |`);
    }
    return { id, title: section.slice(0, end).trim(), text, variables: templateVariables(text) };
  });
  const cover = commercial.split(/^### Сопроводительное сообщение\s*$/m)[1]?.trim() ?? "";
  return { regulation: beforeSpec.replace("Проект для утверждения руководителем", "Утверждён владельцем").trim(), scripts, templates, cover };
}

export function templateVariables(text: string) {
  return [...new Set([...text.matchAll(/\[([^\[\]\n]+)\]/g)].map(match => match[1]!))];
}

export function fillProposal(text: string, fields: Record<string, string>) {
  return text.replace(/\[([^\[\]\n]+)\]/g, (placeholder, name: string) => fields[name] || placeholder);
}
