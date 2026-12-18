import "server-only";
import { Pool, type PoolClient, type QueryResultRow } from "pg";
import { buildPoolConfig, parseDatabaseUrl } from "@/lib/db/config";
import { migrations } from "./schema";

const shared = globalThis as typeof globalThis & { tekPool?: Pool; tekSchema?: Promise<void> };

export function tekConnection(env: Record<string,string|undefined> = process.env) {
  const url = env.TEK_DATABASE_URL?.trim();
  const target = url && parseDatabaseUrl(url);
  const current = env.DATABASE_URL && parseDatabaseUrl(env.DATABASE_URL);
  if (!target || !target.database || !target.user || !url) return null;
  // Имена баз должны отличаться даже при DNS-алиасах одного PostgreSQL.
  if ((current && target.database === current.database) || url === env.DATABASE_URL?.trim()) return null;
  return buildPoolConfig({ DATABASE_URL: url, DATABASE_SSL: env.TEK_DATABASE_SSL, DATABASE_CA_CERT: env.TEK_DATABASE_CA_CERT });
}

function pool() {
  const config = tekConnection();
  if (!config) throw new Error("TEK_DATABASE_NOT_CONFIGURED");
  if (!shared.tekPool) {
    shared.tekPool = new Pool({ ...config, max: 4, application_name: "integro-tek", statement_timeout: 15000, connectionTimeoutMillis: 5000 });
    shared.tekPool.on("error", () => console.error("[tek] idle database connection failed"));
  }
  return shared.tekPool;
}

async function transaction<T>(fn: (db: PoolClient) => Promise<T>) {
  const db = await pool().connect();
  try {
    await db.query("BEGIN");
    const value = await fn(db);
    await db.query("COMMIT");
    return value;
  } catch (error) {
    await db.query("ROLLBACK").catch(() => {});
    throw error;
  } finally { db.release(); }
}

export function ensureTekSchema() {
  return shared.tekSchema ??= transaction(async db => {
    await db.query("SELECT pg_advisory_xact_lock(4812391)");
    const existing = await db.query<{ main: string | null }>("SELECT to_regclass('public.requests')::text AS main");
    if (existing.rows[0]?.main) throw new Error("TEK_DATABASE_IS_INTEGRO");
    await db.query("CREATE TABLE IF NOT EXISTS public.tek_migrations(id text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())");
    const applied = await db.query<{ id: string }>("SELECT id FROM public.tek_migrations");
    for (const migration of migrations) {
      if (applied.rows.some(row => row.id === migration.id)) continue;
      await db.query(migration.sql);
      await db.query("INSERT INTO public.tek_migrations(id) VALUES ($1)", [migration.id]);
    }
  }).catch(error => { shared.tekSchema = undefined; throw error; });
}

export async function tekQuery<T extends QueryResultRow>(sql: string, params: unknown[] = []) {
  await ensureTekSchema();
  return (await pool().query<T>(sql, params)).rows;
}

export async function tekTransaction<T>(fn: (db: PoolClient) => Promise<T>) {
  await ensureTekSchema();
  return transaction(fn);
}

export async function closeTekPool() {
  const existing = shared.tekPool;
  shared.tekPool = undefined;
  shared.tekSchema = undefined;
  await existing?.end();
}
