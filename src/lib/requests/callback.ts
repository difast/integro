export const callbackLabel = "Обратный звонок";

const callbackServices = new Set([
  "stroitelno-tehnicheskaya-ekspertiza",
  "sudebnaya-ekspertiza-remonta",
  "ekspertiza-remonta-kvartiry",
  "ekspertiza-remonta-doma",
  "obsledovanie-konstruktsiy",
  "proverka-smet",
]);

export function isCallbackServicePage(slug: string): boolean {
  return callbackServices.has(slug);
}
