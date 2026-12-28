import "server-only";
import { isMailConfigured, sendMailingMessage } from "@/lib/mail";
import { renderMailingEmail, renderSubscriptionEmail } from "@/lib/mail-templates";
import { absoluteUrl } from "@/lib/site";
import { mailingActionUrl } from "./model";
import { claimMailingConfirmation, claimMailingRecipient, finishMailingDelivery, mailingDelivery, recoverMailingDeliveries } from "./repository";

async function sendConfirmations() {
  for (let attempt = 0; attempt < 3; attempt++) {
    const item = await claimMailingConfirmation();
    if (!item) return;
    const link = absoluteUrl(mailingActionUrl(item.token, "confirm"));
    if (!link) return;
    try {
      await sendMailingMessage(item.email, renderSubscriptionEmail(link));
    } catch {
      // Повтор по SMTP может привести к дублю, если сервер принял письмо и оборвал соединение.
      console.error("[mailing] confirmation delivery failed");
    }
  }
}

async function sendBroadcasts() {
  await recoverMailingDeliveries();
  for (let attempt = 0; attempt < 5; attempt++) {
    const item = await claimMailingRecipient();
    if (!item) return;
    const { campaign_id: campaign, email } = item;
    const message = await mailingDelivery(campaign, email);
    const link = message && absoluteUrl(mailingActionUrl(message.token, "unsubscribe"));
    const optOutEndpoint = message && absoluteUrl(`/api/mailing/unsubscribe?token=${message.token}`);
    if (!message || !link || !optOutEndpoint) {
      await finishMailingDelivery(campaign, email, "skipped");
      continue;
    }
    let status: "sent" | "failed" | "unknown";
    try {
      await sendMailingMessage(email, {
        ...renderMailingEmail(message.subject, message.body, link),
        headers: { "List-Unsubscribe": `<${optOutEndpoint}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" },
      });
      status = "sent";
    } catch (error) {
      const responseCode = (error as { responseCode?: number } | null)?.responseCode;
      status = responseCode && responseCode >= 400 && responseCode <= 599 ? "failed" : "unknown";
    }
    await finishMailingDelivery(campaign, email, status);
  }
}

let working = false;

export async function deliverMailings() {
  if (working || !isMailConfigured() || !absoluteUrl("/")) return;
  working = true;
  try {
    const results = await Promise.allSettled([sendConfirmations(), sendBroadcasts()]);
    if (results.some(result => result.status === "rejected")) console.error("[mailing] queue operation failed");
  } finally {
    working = false;
  }
}
