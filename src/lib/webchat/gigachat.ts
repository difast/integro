import "server-only";
import { randomUUID } from "node:crypto";
import { request } from "node:https";
import { rootCertificates } from "node:tls";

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

export async function selectGigaChatAnswer(options: string, topics: string): Promise<string | undefined> {
  const accessToken = await getAccessToken();
  try {
    const result = await postJson<{ choices?: { message?: { content?: string } }[] }>(
      completionUrl,
      { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" },
      JSON.stringify({
        model: "GigaChat-2",
        temperature: 0.1,
        max_tokens: 20,
        messages: [
          { role: "system", content: `Выбери ровно один код ответа из списка ниже по распознанным темам вопроса. Верни только код, без кавычек. Если тем недостаточно, вопрос сложнее готового ответа или подходит несколько разных ответов, верни request. Цены, сроки, условия и частные случаи всегда направляй в request.\n${options}` },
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
