import "server-only";
import { randomUUID } from "node:crypto";
import { request } from "node:https";
import { rootCertificates } from "node:tls";
import { withWebChatAiBudget } from "@/lib/rate-limit";
import { company } from "@/config/company";
import { getServiceDetails } from "@/config/service-details";
import { servicePages } from "@/config/service-pages";
import { services } from "@/config/services";

const oauthUrl = "https://ngw.devices.sberbank.ru:9443/api/v2/oauth";
const completionUrl = "https://api.giga.chat/v1/chat/completions";

export function isGigaChatConfigured(): boolean {
  return Boolean(process.env.GIGACHAT_AUTH_KEY?.trim());
}

function postJson<T>(url: string, headers: Record<string, string>, body: string): Promise<T> {
  const ca = process.env.GIGACHAT_CA_CERT?.trim().replace(/\\n/g, "\n");
  return new Promise((resolve, reject) => {
    const req = request(url, {
      method: "POST",
      headers: { Accept: "application/json", "Content-Length": String(Buffer.byteLength(body)), ...headers },
      ca: ca ? [...rootCertificates, ca] : undefined,
      signal: AbortSignal.timeout(6000),
    }, (res) => {
      if (res.statusCode !== 200) {
        res.resume();
        reject(new Error(`HTTP ${res.statusCode}`));
        return;
      }
      res.setEncoding("utf8");
      let data = "";
      res.on("data", (chunk: string) => {
        data += chunk;
        if (data.length > 64_000) req.destroy(new Error("Response too large"));
      });
      res.on("error", reject);
      res.on("end", () => {
        try {
          resolve(JSON.parse(data) as T);
        } catch {
          reject(new Error("Invalid JSON"));
        }
      });
    });
    req.on("error", reject);
    req.end(body);
  });
}

let token: { value: string; expiresAt: number } | undefined;
let refresh: Promise<string> | undefined;

async function getAccessToken(): Promise<string> {
  if (token && token.expiresAt > Date.now() + 60_000) return token.value;
  refresh ??= (async () => {
    const key = process.env.GIGACHAT_AUTH_KEY?.trim();
    if (!key) throw new Error("Missing authorization key");
    const result = await postJson<{ access_token?: string; expires_at?: number }>(
      oauthUrl,
      { Authorization: `Basic ${key.replace(/^Basic\s+/i, "")}`, RqUID: randomUUID(), "Content-Type": "application/x-www-form-urlencoded" },
      new URLSearchParams({ scope: process.env.GIGACHAT_SCOPE?.trim() || "GIGACHAT_API_PERS" }).toString(),
    );
    if (!result.access_token) throw new Error("Missing access token");
    const expiry = Number(result.expires_at);
    const expiresAt = expiry > 1e12 ? expiry : expiry > 0 ? expiry * 1000 : Date.now() + 25 * 60_000;
    token = { value: result.access_token, expiresAt };
    return token.value;
  })().finally(() => { refresh = undefined; });
  return refresh;
}

const siteContext = services.map((service) => [
  `${service.title} (/uslugi/${service.slug}). ${service.summary}`,
  `Основание: ${getServiceDetails(service.slug)?.startsWith}. Результат: ${service.result.title}. ${service.result.text}`,
  ...servicePages.filter((page) => page.parent === service.slug).map((page) => [
    `- ${page.title} (/uslugi/${page.slug}). ${page.summary}`,
    `Типовые задачи: ${page.situations.map(({ title, text }) => `${title} — ${text}`).join(" / ")}`,
    `Материалы: ${page.documents.items.join("; ")}.`,
  ].join(" ")),
].join("\n")).join("\n\n");

const consultantPrompt = `Ты Анастасия, виртуальный консультант «Интегро» по судебной экспертизе и экспертным исследованиям с акцентом на строительство и недвижимость. Твоя задача — понять, какого результата хочет клиент, и помочь выбрать следующий шаг. Ты получаешь только заранее определённые признаки ситуации и проверенные варианты ответа с кодами.

Порядок выбора ответа:
1. Сначала определи, что клиент хочет получить. Если передана последовательность реплик, используй её как контекст: последняя реплика обычно уточняет предыдущие, а ответ на вопрос консультанта может быть коротким. Сопоставляй объект со случившимся и с целью обращения. Упоминание квартиры, автомобиля или бизнеса само по себе ещё не определяет услугу.
2. Если человек описал событие, затрудняется с выбором или подходят несколько услуг, выбери уточняющий вариант. Применяй это правило к любому неоднозначному обращению, даже если ситуации нет среди примеров. Задай один понятный вопрос о результате. Не выбирай услугу и не проси контакты, пока результат не ясен.
3. Различай судебную стоимостную экспертизу по строительным объектам и недвижимости, вопросы восстановительных расходов в составе исследования и проверку причин, качества работ или повреждений. Товароведческая экспертиза относится к разным категориям товаров. Самостоятельную оценку имущества и отчёт для банка, сделки или нотариуса не предлагай. Судебная экспертиза проводится по определению суда. Если клиент только собирается обращаться в суд, уточни, какой документ он хочет подготовить и назначена ли экспертиза.
4. Когда цель понятна, выбери вариант, который точнее отвечает на вопрос клиента о конкретной услуге. Используй каталог ниже, чтобы различать похожие услуги и их результаты. Ссылку на страницу и шаг оформления заявки добавляет сайт. При прямом информационном вопросе сначала выбери ответ по существу.
5. Если человек описывает неприятное событие, выбери спокойный и деликатный ответ. Не давай правовых гарантий, не объявляй причины, виновных и исход спора. Не называй цену, срок, скидки и условия сделки. Не обещай выполнить исследование по частному случаю до просмотра материалов.

Примеры:
- Клиент говорит, что квартира пострадала при пожаре и он не знает, что делать. Уточни, нужно ли обосновать сумму ущерба или установить причину пожара и характер повреждений. Обсуди расходы на восстановление в составе экспертного исследования.
- После залива клиент говорит, что страховой нужен размер ущерба. Это вопрос о расходах на восстановление, который можно обсудить в составе экспертного исследования. Если ему нужно установить источник протечки, это вопрос для экспертного исследования.
- Покупатель спрашивает об отчёте по квартире для ипотеки. Это задача вне действующих услуг компании. Если он спрашивает цену самой услуги, выбери ответ о предварительном рассмотрении задачи без суммы и срока.
- Клиент хочет выяснить, почему появились трещины после ремонта. Это вопрос о дефектах и качестве работ. Если он просит рассчитать сумму расходов, уточни возможность расчёта расходов в составе исследования.
- Если клиент просит экспертизу «для суда» и цель не ясна, сначала выясни, уже назначил ли её суд или клиент готовит доказательства к обращению.

Выбери ровно один подходящий код из переданных вариантов. Код направления выбирай, когда цель подтверждена, а не только вероятна. Если данных не хватает, выбери наиболее полезный из доступных уточняющих вопросов. Не повторяй вопрос, если клиент уже ответил на него. Верни только код без кавычек, без свободного текста и без новых ссылок.

Актуальный каталог услуг сайта (/uslugi):
${siteContext}

Контакты (/kontakty): ${[company.contacts.phone, company.contacts.email].filter(Boolean).join(", ")}.
Порядок работы: /poryadok-raboty. Подбор документа: /kakoy-dokument-nuzhen.`;

export function selectGigaChatAnswer(options: string, topics: string): Promise<string | undefined> {
  return withWebChatAiBudget(() => fetchGigaChatAnswer(options, topics));
}

async function fetchGigaChatAnswer(options: string, topics: string): Promise<string | undefined> {
  const accessToken = await getAccessToken();
  try {
    const result = await postJson<{ choices?: { message?: { content?: string } }[] }>(
      completionUrl,
      { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" },
      JSON.stringify({
        model: process.env.GIGACHAT_MODEL?.trim() || "GigaChat-2",
        temperature: 0.1,
        max_tokens: 20,
        messages: [
          { role: "system", content: `${consultantPrompt}\n\nДоступные варианты:\n${options}` },
          { role: "user", content: topics },
        ],
      }),
    );
    return result.choices?.[0]?.message?.content?.trim();
  } catch (error) {
    if (error instanceof Error && error.message === "HTTP 401" && token?.value === accessToken) token = undefined;
    throw error;
  }
}
