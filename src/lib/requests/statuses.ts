/** Рабочий статус отдельно от этапа сделки. Старые коды продолжают читаться. */
export const requestStatuses = [
  { value: "new", label: "Открыта" },
  { value: "in_progress", label: "В процессе" },
  { value: "no_answer", label: "Не дозвонились" },
  { value: "done", label: "Закрыта" },
] as const;

export type ProcessingStatus = (typeof requestStatuses)[number]["value"];
export type RequestStatus = ProcessingStatus | "waiting_client" | "rejected";

export function isRequestStatus(value: unknown): value is RequestStatus {
  return value === "waiting_client" || value === "rejected" || requestStatuses.some(status => status.value === value);
}

export function processingStatus(value: RequestStatus): ProcessingStatus {
  if (value === "waiting_client") return "in_progress";
  if (value === "rejected") return "done";
  return value;
}

export function processingStatusValues(value: RequestStatus): RequestStatus[] {
  if (value === "in_progress") return ["in_progress", "waiting_client"];
  if (value === "done") return ["done", "rejected"];
  return [value];
}

export function statusLabel(value: string): string {
  return isRequestStatus(value) ? requestStatuses.find(status => status.value === processingStatus(value))!.label : value;
}

export const NOTES_MAX_LENGTH = 5000;
