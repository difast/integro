import { notFound } from "next/navigation";
import { TekPage } from "@/components/tek/Workspace";
import { tekSections } from "@/lib/tek/model";

export default async function SectionPage({params,searchParams}: {
  params:Promise<{section:string}>; searchParams:Promise<Record<string,string|string[]|undefined>>;
}) {
  const { section }=await params;
  if (!Object.hasOwn(tekSections,section)) notFound();
  return TekPage(section as keyof typeof tekSections,await searchParams);
}
