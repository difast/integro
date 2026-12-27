import "server-only";
import { createHmac, randomBytes, randomInt, timingSafeEqual } from "node:crypto";
import { query, withTransaction } from "@/lib/db";
import { adminAccountEnabled, type AdminAccountId } from "./password";
import { createPersistentSession, hashToken } from "./session-store";

export const CODE_TTL_SECONDS = 600;
const MAX_ATTEMPTS = 5;

function codeHash(token: string, code: string): string {
  const key = process.env.SMTP_PASSWORD;
  if (!key) throw new Error("SMTP is not configured");
  return createHmac("sha256", key).update(`integro-admin-email-code:${token}:${code}`).digest("hex");
}

export async function newEmailChallenge(account: AdminAccountId) {
  const token = randomBytes(32).toString("base64url");
  const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
  await query(
    "INSERT INTO admin_email_challenges (token_hash,account,code_hash,expires_at) VALUES ($1,$2,$3,now()+make_interval(secs=>$4))",
    [hashToken(token), account, codeHash(token, code), CODE_TTL_SECONDS],
  );
  return { token, code };
}

export async function deleteEmailChallenge(token: string): Promise<void> {
  await query("DELETE FROM admin_email_challenges WHERE token_hash=$1", [hashToken(token)]);
}

export async function verifyEmailChallenge(token: string, code: string, device: string) {
  if (!/^[a-zA-Z0-9_-]{43}$/.test(token) || !/^\d{6}$/.test(code)) return null;
  const key = hashToken(token);
  return withTransaction(async db => {
    const { rows: [challenge] } = await db.query<{ account: AdminAccountId; code_hash: string; attempts: number }>(
      "SELECT account,code_hash,attempts FROM admin_email_challenges WHERE token_hash=$1 AND expires_at>now() FOR UPDATE", [key],
    );
    if (!challenge || challenge.attempts >= MAX_ATTEMPTS || !adminAccountEnabled(challenge.account)) return null;
    if (!timingSafeEqual(Buffer.from(challenge.code_hash, "hex"), Buffer.from(codeHash(token, code), "hex"))) {
      await db.query("UPDATE admin_email_challenges SET attempts=attempts+1 WHERE token_hash=$1", [key]);
      return null;
    }
    await db.query("DELETE FROM admin_email_challenges WHERE token_hash=$1", [key]);
    return createPersistentSession(challenge.account, device, db);
  });
}
