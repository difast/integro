"use server";

import { isMailingEmail } from "@/lib/mailing/model";
import { after } from "next/server";
import { currentServiceUrl } from "@/config/legacy-service-urls";
import { sitePrivacyRevisionDate } from "@/config/legal";
import { getServicePage } from "@/config/service-pages";
import { services } from "@/config/services";
import { getPublicClientIp } from "@/lib/client-ip";
import { describeDbError, isDatabaseConfigured } from "@/lib/db";
import { isMailConfigured, sendMail } from "@/lib/mail";
import { renderRequestEmail } from "@/lib/mail-templates";
import { isRateLimited } from "@/lib/rate-limit";
import { limits, validateRequest, type RequestFields, type RequestFormState } from "@/lib/request-form";
import { callbackLabel, isCallbackServicePage } from "@/lib/requests/callback";
import { describeRequestContext } from "@/lib/requests/context";
import { deliverPendingNotifications } from "@/lib/notifications/delivery";
import { notify } from "@/lib/notifications/service";
import { markError, markOk } from "@/lib/ops/monitor";
import { recordRequestCreated } from "@/lib/requests/history";
import { createRequest, isUuid } from "@/lib/requests/repository";
import { parseAttribution } from "@/lib/requests/attribution";
import { absoluteUrl } from "@/lib/site";
import { validateAndMonitorCaptcha } from "@/lib/ops/captcha";
import { smartCaptchaConfig } from "@/lib/smartcaptcha";

const MIN_FILL_MS = 3_000;

function field(formData: FormData, key: string, max: number): string {
  const value = formData.get(key);
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

/** Путь страницы с формой: только относительный адрес сайта, без протокола и домена. */
function sourcePage(formData: FormData): string | null {
  const value = field(formData, "page", 300);
  return /^\/(?!\/)[\w\-./?=&%~+]*$/.test(value) ? currentServiceUrl(value).slice(0, 300) : null;
}

const SUBMIT_ERROR =
  "Не удалось отправить заявку из-за технической ошибки. Попробуйте ещё раз немного позже или свяжитесь с нами напрямую.";

export async function submitRequest(_prev: RequestFormState, formData: FormData): Promise<RequestFormState> {
  return processRequest(formData, false);
}

export async function submitCallbackRequest(_prev: RequestFormState, formData: FormData): Promise<RequestFormState> {
  return processRequest(formData, true);
}

async function processRequest(formData: FormData, callback: boolean): Promise<RequestFormState> {
  const page = sourcePage(formData);
  const path = page?.split("?")[0];
  const callbackSlug = /^\/uslugi\/([a-z0-9-]+)$/.exec(path ?? "")?.[1];
  const callbackPage = callback && callbackSlug && isCallbackServicePage(callbackSlug) ? getServicePage(callbackSlug) : null;
  const values: RequestFields & { mailingConsent: boolean } = {
    name: callback ? callbackLabel : field(formData, "name", limits.name),
    phone: field(formData, "phone", limits.phone),
    email: callback ? "" : field(formData, "email", limits.email),
    service: callback ? callbackPage?.formService ?? "" : field(formData, "service", 64),
    message: callback ? "" : field(formData, "message", limits.message),
    mailingConsent: !callback && formData.get("mailingConsent") === "on",
  };
  if (callback && path !== "/" && !callbackPage) {
    return { status: "error", message: "Обновите страницу и попробуйте ещё раз.", values };
  }

  // Защита от спама: скрытое поле и минимальное время заполнения формы.
  const honeypot = field(formData, "website", 200);
  const startedAt = Number(field(formData, "startedAt", 20));
  const receivedAt = Date.now();
  if (honeypot || !Number.isFinite(startedAt) || startedAt <= 0 || receivedAt - startedAt < MIN_FILL_MS) {
    return {
      status: "error",
      message: "Не удалось отправить заявку. Подождите несколько секунд и попробуйте ещё раз.",
      values,
    };
  }

  const filledAt = Number(field(formData, "filledAt", 20));
  const fillDurationMs = Number.isFinite(filledAt) && filledAt >= startedAt && filledAt <= receivedAt
    ? filledAt - startedAt : receivedAt - startedAt;

  // Те же правила, что и в браузере (src/lib/request-form.ts), — сервер проверяет всё повторно.
  const fieldErrors: RequestFormState["fieldErrors"] = validateRequest(values, formData.get("consent") === "on", callback ? "callback" : "form");

  const serviceTitle =
    values.service === "" || values.service === "other"
      ? "Не выбрано"
      : services.find((service) => service.slug === values.service)?.title;
  if (values.mailingConsent && !isMailingEmail(values.email)) fieldErrors.email = "Укажите email для рассылки или снимите отметку о подписке";
  if (!serviceTitle) fieldErrors.service = "Выберите направление из списка";

  if (Object.keys(fieldErrors).length > 0) {
    return { status: "error", message: "Проверьте заполнение формы.", fieldErrors, values };
  }

  const databaseEnabled = isDatabaseConfigured();
  const mailEnabled = isMailConfigured();
  if (!databaseEnabled && !mailEnabled) {
    console.error("[request-form] request storage is not configured: set DATABASE_URL (and optionally SMTP_*)");
    return {
      status: "error",
      message: "Приём заявок через сайт временно недоступен. Приносим извинения.",
      values,
    };
  }

  // Ключ отправки создаётся в браузере при открытии формы: повторная отправка той же
  // заявки (двойное нажатие, повтор после сбоя сети) не создаёт дубликат.
  const submissionKey = field(formData, "submissionKey", 36);
  if (!isUuid(submissionKey)) {
    return { status: "error", message: "Не удалось отправить заявку. Обновите страницу и попробуйте ещё раз.", values };
  }

  const captchaToken = formData.get("smartCaptchaToken");
  const captchaMode = smartCaptchaConfig().mode;
  try {
    const ip = await getPublicClientIp();
    const usesCaptcha = captchaMode === "enabled" && typeof captchaToken === "string" && captchaToken.length > 0 && captchaToken.length <= 8192;
    const limit = usesCaptcha ? 30 : 5;
    if (await isRateLimited("request:all", 180, 300) ||
        (!usesCaptcha && await isRateLimited("request:all:other", 30, 300)) ||
        (ip && await isRateLimited(`request:${usesCaptcha ? "captcha" : "other"}:${ip}`, limit))) {
      return { status: "error", message: "Слишком много заявок за короткое время. Попробуйте позже.", values };
    }
  } catch {
    return { status: "error", message: SUBMIT_ERROR, values };
  }

  const captcha = await validateAndMonitorCaptcha(captchaToken);
  if (captcha !== "ok") {
    return {
      status: "error",
      message: captcha === "invalid"
        ? callback ? "Проверка не пройдена. Нажмите «Перезвоните мне» ещё раз."
          : "Проверка не пройдена. Нажмите «Отправить заявку» ещё раз."
        : "Проверка временно недоступна. Попробуйте позже или свяжитесь с нами напрямую.",
      values,
    };
  }

  const pageContext = describeRequestContext(page);
  const context = callback ? [callbackLabel, pageContext].filter(Boolean).join("; ").slice(0, 300) : pageContext;
  const requestTopic = callback ? "обратный звонок" : serviceTitle === "Не выбрано" ? "обращение" : serviceTitle;
  let requestId: string | null = null;
  let isNew = true;
  let review = false;
  if (databaseEnabled) {
    try {
      const input = {
        submissionKey,
        screenPublic: true,
        fillDurationMs,
        name: values.name,
        phone: values.phone,
        email: values.email,
        mailingConsent: values.mailingConsent,
        service: values.service === "other" ? "" : values.service,
        serviceTitle: serviceTitle as string,
        message: values.message,
        sourcePage: page,
        context,
        consentRevision: sitePrivacyRevisionDate,
        attribution: parseAttribution(formData.get("attribution")),
      };
      const saved = await createRequest(input);
      requestId = saved.id;
      isNew = saved.created;
      review = Boolean(saved.review);
    } catch (error) {
      // В журнал — только код и текст ошибки, без данных заявки.
      console.error("[request-form] failed to save request:", describeDbError(error));
      await markError("site", "create_request", describeDbError(error));
      return { status: "error", message: SUBMIT_ERROR, values };
    }
    if (isNew && requestId) {
      const id = requestId;
      await markOk("site", "create_request");
      await recordRequestCreated(id, "site");
      if (!review) await notify({
        type: "request_site",
        channel: "site",
        title: `Новая заявка с сайта: ${callback ? requestTopic : serviceTitle}`,
        body: values.name,
        link: `/admin/zayavki/${id}`,
        dedupeKey: `request:${id}`,
      });
      if (!review) after(() => deliverPendingNotifications());
    }
  }

  if (mailEnabled && isNew && !review) {
    const adminLink = requestId ? absoluteUrl(`/admin/zayavki/${requestId}`) : null;
    const email = renderRequestEmail({
      title: callback ? "Запрос обратного звонка" : "Новая заявка с сайта",
      fields: [
        ...(callback ? [] : [["Имя", values.name] as const]),
        ["Телефон", values.phone || "—"],
        ...(callback ? [] : [["Email", values.email || "—"] as const]),
        ["Направление", serviceTitle ?? "Не выбрано"],
        ...(context ? [["Контекст", context] as const] : []),
        ["Отправлено", `${new Date().toLocaleString("ru-RU", { timeZone: "Europe/Moscow" })} (МСК)`],
      ],
      description: values.message,
      details: `Заявитель отметил согласие на обработку персональных данных (редакция от ${sitePrivacyRevisionDate}).`,
      adminLink,
    });

    try {
      await sendMail({
        subject: `Заявка с сайта: ${requestTopic}`,
        ...email,
        replyTo: values.email || undefined,
      });
    } catch (error) {
      const reason = error instanceof Error ? error.message : "unknown error";
      if (!databaseEnabled) {
        console.error("[request-form] failed to send email:", reason);
        return { status: "error", message: SUBMIT_ERROR, values };
      }
      // Заявка уже сохранена в базе — письмо только уведомление.
      console.error("[request-form] request saved, notification email failed:", reason);
    }
  }

  return {
    status: "success",
    message: callback ? "Запрос принят. Мы перезвоним по указанному номеру."
      : "Заявка отправлена. Мы свяжемся с вами по указанным контактам.",
  };
}
