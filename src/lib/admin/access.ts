import { taxPath } from "@/lib/tax-calendar/model";

const ownerSections = new Set([
  "/admin/otdel-prodazh",
  "/admin/koordinatsiya",
  "/admin/plan-prodazh",
  taxPath,
  "/admin/analitika",
  "/admin/statistika",
  "/admin/marketing",
  "/admin/ispolniteli",
]);

export function isOwnerAdminSection(href: string): boolean {
  return ownerSections.has(href);
}

export const ownerActionMessage = "Это действие доступно только руководителю.";
