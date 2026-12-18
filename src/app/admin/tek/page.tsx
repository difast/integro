import { TekPage } from "@/components/tek/Workspace";

export default async function DashboardPage({ searchParams }: {searchParams:Promise<Record<string,string|string[]|undefined>>}) {
  return TekPage("dashboard",await searchParams);
}
