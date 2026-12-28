"use server";

import { redirect } from "next/navigation";
import { describeDbError } from "@/lib/db";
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
import { company } from "@/config/company";
import { services } from "@/config/services";
import { getChatClient } from "@/lib/chat/repository";
import { CURRENCIES, isPaymentStatus, isRequestChannel, isRequestStage, manualChannels, type RequestChannel } from "@/lib/requests/funnel";
import { listDirections } from "@/lib/sales-plan/repository";
import { recordRequestCreated } from "@/lib/requests/history";
import { parseDate, parseMoney } from "@/lib/requests/parse";
import { confirmRequestReview, createRequest, deleteRequest, isUuid, listLossReasons, SalesWorkflowManagedError, saveLossReason, updateRequestWork } from "@/lib/requests/repository";
import { isRequestStatus, NOTES_MAX_LENGTH } from "@/lib/requests/statuses";

export type ActionState = { status: "idle" | "success" | "error"; message?: string };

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
  const directionRaw = formData.get("directionId");
  const directionId = typeof directionRaw === "string" && directionRaw ? directionRaw : null;
  const lossRaw = formData.get("lossReasonId");
  const lossReasonId = typeof lossRaw === "string" && /^\d{1,9}$/.test(lossRaw) ? Number(lossRaw) : null;
  if (stage === "lost" && lossReasonId === null) return { status: "error", message: "Для проигранной сделки выберите причину потери." };

  try {
    if (lossReasonId !== null && !(await listLossReasons(true)).some((r) => r.id === lossReasonId)) {
      return { status: "error", message: "Причина потери не найдена." };
    }
    if (directionId !== null && !(await listDirections()).some((d) => d.id === directionId)) {
      return { status: "error", message: "Направление не найдено." };
    }
    const updated = await updateRequestWork(id, {
      status,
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
      directionId,
    });
    if (!updated) return { status: "error", message: "Заявка не найдена — возможно, она удалена." };
  } catch (error) {
    if (error instanceof SalesWorkflowManagedError) return { status: "error", message: error.message };
    console.error("[admin] update failed:", describeDbError(error));
    return { status: "error", message: GENERIC_ERROR };
  }
  revalidatePath(`/admin/zayavki/${id}`);
  return { status: "success", message: "Изменения сохранены." };
}

/** Заявка, зарегистрированная вручную: обращение по WhatsApp, Авито, телефону, почте и т. п. */
export async function createManualRequest(_prev: ActionState, formData: FormData): Promise<ActionState> {
  try {
    await requireAdmin();
  } catch {
    return { status: "error", message: "Сессия истекла. Войдите снова." };
  }
  const channel = formData.get("channel");
  const chatClientId = formData.get("chatClientId");
  const name = text(formData.get("name"), 100);
  const phone = text(formData.get("phone"), 30);
  const email = text(formData.get("email"), 120);
  const message = text(formData.get("message"), 3000);
  const serviceSlug = text(formData.get("service"), 64);
  const service = services.find((s) => s.slug === serviceSlug);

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
  } else {
    return { status: "error", message: "Выберите канал обращения." };
  }
  if (name.length < 2) return { status: "error", message: "Укажите имя клиента." };
  if (message.length < 5) return { status: "error", message: "Кратко опишите обращение." };

  let id: string;
  try {
    const saved = await createRequest({
      submissionKey: randomUUID(),
      name,
      phone,
      email,
      service: service?.slug ?? "",
      serviceTitle: service?.title ?? "Не выбрано",
      message,
      sourcePage: null,
      context: linkedClient ? "Создана оператором из диалога" : "Зарегистрирована вручную",
      // Согласие на обработку ПД при ручной регистрации подтверждает оператор (см. ADMIN_OPERATIONS.md).
      consentRevision: company.legalRevisionDate,
      channel: resolvedChannel,
      chatClientId: linkedClient,
      sourceNote: text(formData.get("sourceNote"), 200) || null,
    });
    id = saved.id;
    await recordRequestCreated(id, "admin");
  } catch (error) {
    console.error("[admin] manual request failed:", describeDbError(error));
    return { status: "error", message: GENERIC_ERROR };
  }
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
  redirect("/admin?deleted=1");
}


export async function confirmRequestReviewAction(id: string): Promise<void> {
  await requireAdmin();
  if (!isUuid(id)) return;
  await confirmRequestReview(id);
  revalidatePath("/admin");
  revalidatePath(`/admin/zayavki/${id}`);
}
