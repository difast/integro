import { isRequestStatus, processingStatus, statusLabel } from "@/lib/requests/statuses";

const styles: Record<string, string> = {
  new: "bg-[#e9eeff] text-[#394bae]",
  in_progress: "bg-[#e7f2ff] text-[#1e5693]",
  no_answer: "bg-yellow-100 text-yellow-900 ring-1 ring-inset ring-yellow-300",
  done: "bg-[#e7f5ed] text-[#286447]",
};

export function StatusBadge({ status }: { status: string }) {
  const tone = isRequestStatus(status) ? styles[processingStatus(status)] : undefined;
  return (
    <span className={`inline-flex max-w-full items-center gap-1.5 rounded-full px-2.5 py-1 text-xs leading-tight font-medium ${tone ?? "bg-mist text-ink"}`}>
      <span aria-hidden="true" className="h-1.5 w-1.5 shrink-0 rounded-full bg-current" />
      {statusLabel(status)}
    </span>
  );
}
