"use server";

import { redirect } from "next/navigation";
import { describeDbError, withTransaction } from "@/lib/db";
import { headers } from "next/headers";
import { getPublicClientIp } from "@/lib/client-ip";
import { ownerActionMessage } from "@/lib/admin/access";
import { adminSetupProblems, currentAdminSession, currentLoginChallenge, endSession, getAdminAccount, requireAdmin, setAdminSessionCookie, setLoginCodeCookie } from "@/lib/admin/auth";
import { adminAccountForLogin, adminEmailFor, verifyAdminCredentials } from "@/lib/admin/password";
import { deleteAccountSessions, deviceLabel, revokeAdminDevice } from "@/lib/admin/session-store";
import { CODE_TTL_SECONDS, deleteEmailChallenge, newEmailChallenge, verifyEmailChallenge } from "@/lib/admin/email-code";
import { sendAdminLoginCode } from "@/lib/mail";
import { isRateLimited } from "@/lib/rate-limit";
import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { salesPath } from "@/lib/sales-workflow/repository";
import { company } from "@/config/company";
import { setRequestCampaign } from "@/lib/marketing/campaign-repository";
import { requestDirection, unnamedRequest } from "@/lib/requests/directions";
import { getChatClient } from "@/lib/chat/repository";
import { CURRENCIES, isPaymentStatus, isRequestChannel, isRequestStage, manualChannels, manualRequestContext, type RequestChannel } from "@/lib/requests/funnel";
import { recordRequestCreated } from "@/lib/requests/history";
import { parseDate, parseMoney } from "@/lib/requests/parse";
import { confirmRequestReview, createRequest, deleteRequest, isUuid, listLossReasons, SalesWorkflowManagedError, saveLossReason, updateRequestWork } from "@/lib/requests/repository";
import { isRequestStatus, processingStatus, NOTES_MAX_LENGTH } from "@/lib/requests/statuses";

export type ActionState = { status: "idle" | "success" | "error"; message?: string; revision?: string };

const GENERIC_ERROR = "Не удалось выполнить действие из-за технической ошибки. Попробуйте ещё раз.";

export async function login(_prev: ActionState, formData: FormData): Promise<ActionState> {
  if (adminSetupProblems().length > 0) {
    return { status: "error", message: "Вход отключён: администратор сервера не завершил настройку." };
  }

  const username = formData.get("username");
  if (typeof username !== "string" || !username.trim() || username.length > 254) {
    return { status: "error", message: "Введите логин." };
  }

  const password = formData.get("password");
  if (typeof password !== "string" || password.length === 0 || password.length > 256) {
    return { status: "error", message: "Введите пароль." };
  }

  try {
    const account = verifyAdminCredentials(username, password);
    if (!account) {
      const ip = await getPublicClientIp();
      const scope = adminAccountForLogin(username);
      const limited = (ip && await isRateLimited(`admin:password:ip:${ip}`, 10, 900)) ||
        await isRateLimited(`admin:password:account:${scope}`, 10, 900);
      if (limited) return { status: "error", message: "Слишком много неудачных попыток. Повторите вход через 15 минут." };
      await new Promise(resolve => setTimeout(resolve, 500));
      return { status: "error", message: "Неверный логин или пароль." };
    }
    if (await isRateLimited(`admin:email:send:${account}`, 4, 900)) {
      return { status: "error", message: "Слишком много запросов кода. Используйте последнее письмо или повторите через 15 минут." };
    }
    const previous = await currentLoginChallenge();
    const { token, code } = await newEmailChallenge(account);
    try {
      await sendAdminLoginCode(adminEmailFor(account), code);
    } catch {
      await deleteEmailChallenge(token).catch(() => {});
      console.error("[admin] sign-in code delivery failed");
      return { status: "error", message: "Не удалось отправить код. Повторите позже или обратитесь к администратору." };
    }
    if (previous) await deleteEmailChallenge(previous);
    await setLoginCodeCookie(token, CODE_TTL_SECONDS);
  } catch (error) {
    console.error("[admin] login failed:", describeDbError(error));
    return { status: "error", message: "Вход временно недоступен. Повторите позже." };
  }
  redirect("/admin/vhod?step=code");
}

export async function confirmLoginCode(_previous: ActionState, form: FormData): Promise<ActionState> {
  const code = form.get("code");
  if (typeof code !== "string" || !/^\d{6}$/.test(code.trim())) return { status:"error", message:"Введите шесть цифр из письма." };
  const challenge = await currentLoginChallenge();
  if (!challenge) return { status:"error", message:"Время действия кода истекло. Начните вход заново." };
  try {
    const session = await verifyEmailChallenge(challenge, code.trim(), deviceLabel((await headers()).get("user-agent") ?? ""));
    if (!session) return { status:"error", message:"Код неверный, истёк или исчерпаны попытки. При необходимости начните вход заново." };
    await setAdminSessionCookie(session.token);
    await setLoginCodeCookie("", 0);
  } catch (error) {
    console.error("[admin] code check failed:", describeDbError(error));
    return { status:"error", message:"Не удалось проверить код. Повторите позже." };
  }
  redirect("/admin");
}

export async function cancelLoginCode(): Promise<void> {
  const challenge = await currentLoginChallenge();
  if (challenge) await deleteEmailChallenge(challenge).catch(() => {});
  await setLoginCodeCookie("", 0);
  redirect("/admin/vhod");
}

export async function revokeAdminDeviceAction(id: string): Promise<void> {
  const [account, token] = await Promise.all([getAdminAccount(), currentAdminSession()]);
  if (!account || !token || !isUuid(id)) return;
  await revokeAdminDevice(account, id, token);
  revalidatePath("/admin/ustroystva");
}

export async function logout(): Promise<void> {
  await endSession();
  redirect("/admin/vhod");
}

/** Завершает все сессии текущего аккаунта. */
export async function logoutEverywhere(): Promise<void> {
  try {
    const account = await getAdminAccount();
    if (account) await deleteAccountSessions(account);
  } catch (error) {
    console.error("[admin] logout everywhere failed:", describeDbError(error));
  }
  await endSession();
  redirect("/admin/vhod");
}

const text = (raw: FormDataEntryValue | null, max: number) => (typeof raw === "string" ? raw.replace(/\r\n?/g, "\n").trim().slice(0, max) : "");

export async function saveRequest(_prev: ActionState, formData: FormData): Promise<ActionState> {
  try {
    await requireAdmin();
  } catch {
    return { status: "error", message: "Сессия истекла. Войдите снова." };
  }

  const id = formData.get("id");
  const status = formData.get("status");
  const notes = formData.get("notes");
  const stage = formData.get("stage");
  const channel = formData.get("channel");
  const paymentStatus = formData.get("paymentStatus");
  const currency = formData.get("currency");
  if (!isUuid(id) || !isRequestStatus(status) || typeof notes !== "string" || !isRequestStage(stage) || !isRequestChannel(channel) || !isPaymentStatus(paymentStatus)) {
    return { status: "error", message: "Некорректные данные формы." };
  }
  if (typeof currency !== "string" || !(CURRENCIES as readonly string[]).includes(currency)) return { status: "error", message: "Выберите валюту из списка." };
  if (notes.length > NOTES_MAX_LENGTH) {
    return { status: "error", message: `Заметки не должны превышать ${NOTES_MAX_LENGTH} символов.` };
  }
  const dealAmount = parseMoney(formData.get("dealAmount"));
  const paidAmount = parseMoney(formData.get("paidAmount"));
  const contractDate = parseDate(formData.get("contractDate"));
  const paidAt = parseDate(formData.get("paidAt"));
  if (dealAmount === "bad" || paidAmount === "bad") return { status: "error", message: "Сумма — число, например 15000 или 15 000,50." };
  if (contractDate === "bad" || paidAt === "bad") return { status: "error", message: "Проверьте даты." };
  if (paymentStatus !== "none" && !paidAmount) return { status: "error", message: "Укажите полученную сумму или выберите «Оплаты нет»." };
  // Дата оплаты нужна, чтобы выручка попала в нужный месяц плана продаж.
  if (paymentStatus !== "none" && !paidAt) return { status: "error", message: "Укажите дату поступления оплаты." };
  const serviceValue = formData.get("service");
  const serviceSelection = serviceValue === null || serviceValue === "keep" ? undefined : requestDirection(text(serviceValue, 64));
  if (serviceValue !== null && serviceValue !== "keep" && !serviceSelection) {
    return { status: "error", message: "Выберите направление из списка." };
  }
  const emailUnavailable = formData.get("emailUnavailable") === "on";
  const contact = formData.has("name") ? {
    name: text(formData.get("name"), 100) || unnamedRequest,
    phone: text(formData.get("phone"), 30),
    email: emailUnavailable ? "" : text(formData.get("email"), 120),
    emailUnavailable,
  } : undefined;
  const lossRaw = formData.get("lossReasonId");
  const lossReasonId = typeof lossRaw === "string" && /^\d{1,9}$/.test(lossRaw) ? Number(lossRaw) : null;
  if (status !== "no_answer" && stage === "lost" && lossReasonId === null) return { status: "error", message: "Для проигранной сделки выберите причину потери." };

  const expectedRevision = formData.get("autoSaveRevision");
  let updated: Date | null;
  try {
    if (status !== "no_answer" && lossReasonId !== null && !(await listLossReasons(true)).some((r) => r.id === lossReasonId)) {
      return { status: "error", message: "Причина потери не найдена." };
    }
    updated = await updateRequestWork(id, {
      status: processingStatus(status),
      notes: notes.replace(/\r\n?/g, "\n").trim(),
      stage,
      lossReasonId,
      lossComment: text(formData.get("lossComment"), 500) || null,
      assignee: text(formData.get("assignee"), 100) || null,
      channel,
      sourceNote: text(formData.get("sourceNote"), 200) || null,
      dealAmount,
      currency,
      contractDate,
      paymentStatus,
      paidAmount,
      paidAt,
      serviceSelection,
      contact,
      message: formData.has("message") ? text(formData.get("message"), 3000) : undefined,
    }, typeof expectedRevision === "string" ? expectedRevision : undefined);
    if (!updated) return { status: "error", message: "Заявка не найдена — возможно, она удалена." };
  } catch (error) {
    if (error instanceof SalesWorkflowManagedError) return { status: "error", message: error.message };
    console.error("[admin] update failed:", describeDbError(error));
    return { status: "error", message: GENERIC_ERROR };
  }
  revalidatePath(`/admin/zayavki/${id}`);
  revalidatePath(`${salesPath}/${id}`);
  revalidatePath(salesPath);
  revalidatePath("/admin");
  revalidatePath("/admin/marketing");
  revalidatePath("/admin/rassylki");
  revalidatePath("/admin/plan-prodazh");
  revalidatePath("/admin/analitika");
  return { status: "success", message: "Изменения сохранены.", revision: updated.toISOString() };
}

/** Заявка, зарегистрированная вручную: обращение по WhatsApp, Авито, телефону, почте и т. п. */
export async function createManualRequest(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const account = await getAdminAccount();
  if (!account) return { status: "error", message: "Сессия истекла. Войдите снова." };
  const channel = formData.get("channel");
  const chatClientId = formData.get("chatClientId");
  const name = text(formData.get("name"), 100) || unnamedRequest;
  const phone = text(formData.get("phone"), 30);
  const emailUnavailable = formData.get("emailUnavailable") === "on";
  const email = emailUnavailable ? "" : text(formData.get("email"), 120);
  const message = text(formData.get("message"), 3000);
  const service = requestDirection(text(formData.get("service"), 64));
  const campaign = text(formData.get("campaign"), 36);
  if (!service) return { status: "error", message: "Выберите направление из списка." };
  if (campaign && (!isUuid(campaign) || account !== "primary")) return { status: "error", message: "Выберите доступную рекламную кампанию." };

  let resolvedChannel: RequestChannel;
  let linkedClient: string | null = null;
  if (isUuid(chatClientId)) {
    // Заявка из диалога: канал и клиент берутся из карточки, а не из формы.
    const client = await getChatClient(chatClientId).catch(() => null);
    if (!client) return { status: "error", message: "Диалог не найден." };
    resolvedChannel = client.channel;
    linkedClient = client.id;
  } else if (typeof channel === "string" && manualChannels.some((c) => c.value === channel)) {
    resolvedChannel = channel as RequestChannel;
  } else if (!channel) {
    resolvedChannel = "other";
  } else {
    return { status: "error", message: "Выберите канал обращения." };
  }

  let id: string;
  try {
    const saved = await withTransaction(async db => {
      const created = await createRequest({
        submissionKey: randomUUID(),
        name,
        phone,
        email,
        emailUnavailable,
        service: service.slug,
        serviceTitle: service.title,
        message,
        sourcePage: null,
        context: linkedClient ? manualRequestContext.dialog : manualRequestContext.standalone,
        // Согласие на обработку ПД при ручной регистрации подтверждает оператор (см. ADMIN_OPERATIONS.md).
        consentRevision: company.legalRevisionDate,
        channel: resolvedChannel,
        chatClientId: linkedClient,
        sourceNote: text(formData.get("sourceNote"), 200) || null,
      }, db);
      if (campaign) await setRequestCampaign(created.id, campaign, "other", db);
      await recordRequestCreated(created.id, "admin", db);
      return created;
    });
    id = saved.id;
  } catch (error) {
    console.error("[admin] manual request failed:", describeDbError(error));
    return { status: "error", message: GENERIC_ERROR };
  }
  revalidatePath("/admin");
  revalidatePath(salesPath);
  if (campaign) revalidatePath("/admin/marketing");
  revalidatePath("/admin/rassylki");
  revalidatePath("/admin/plan-prodazh");
  revalidatePath("/admin/analitika");
  redirect(`/admin/zayavki/${id}?created=1`);
}

export async function saveLossReasonAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  if (await getAdminAccount() !== "primary") return { status: "error", message: ownerActionMessage };
  const rawId = formData.get("id");
  const id = typeof rawId === "string" && /^\d{1,9}$/.test(rawId) ? Number(rawId) : undefined;
  const title = text(formData.get("title"), 100);
  const sort = Number(formData.get("sort") ?? 0);
  if (!title) return { status: "error", message: "Укажите название причины." };
  try {
    await saveLossReason({ id, title, active: formData.get("active") === "on", sort: Number.isInteger(sort) ? sort : 0 });
  } catch (error) {
    const duplicate = (error as { code?: string }).code === "23505";
    if (!duplicate) console.error("[admin] loss reason failed:", describeDbError(error));
    return { status: "error", message: duplicate ? "Такая причина уже есть." : GENERIC_ERROR };
  }
  revalidatePath("/admin/analitika/prichiny");
  return { status: "success", message: "Сохранено." };
}

export async function removeRequest(_prev: ActionState, formData: FormData): Promise<ActionState> {
  try {
    await requireAdmin();
  } catch {
    return { status: "error", message: "Сессия истекла. Войдите снова." };
  }

  const id = formData.get("id");
  if (!isUuid(id) || formData.get("confirm") !== "yes") {
    return { status: "error", message: "Удаление не подтверждено." };
  }

  try {
    await deleteRequest(id);
  } catch (error) {
    console.error("[admin] delete failed:", describeDbError(error));
    return { status: "error", message: GENERIC_ERROR };
  }
  revalidatePath("/admin/marketing");
  revalidatePath("/admin/rassylki");
  revalidatePath("/admin/plan-prodazh");
  revalidatePath("/admin/analitika");
  revalidatePath(salesPath);
  revalidatePath(`${salesPath}/${id}`);
  redirect("/admin?deleted=1");
}


export async function confirmRequestReviewAction(id: string): Promise<void> {
  await requireAdmin();
  if (!isUuid(id)) return;
  await confirmRequestReview(id);
  revalidatePath("/admin");
  revalidatePath(`/admin/zayavki/${id}`);
}
