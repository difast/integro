import "server-only";
import { Pool, type PoolClient, type QueryResultRow } from "pg";
import { buildPoolConfig, parseDatabaseUrl } from "@/lib/db/config";
import { migrations } from "./schema";

const shared = globalThis as typeof globalThis & { tekPool?: Pool; tekSchema?: Promise<void> };

export function tekConnection(env: Record<string,string|undefined> = process.env) {
  const override = env.TEK_DATABASE_URL?.trim();
  if (!override) return env.DATABASE_URL?.trim() ? buildPoolConfig(env) : null;
  const target = parseDatabaseUrl(override);
  if (!target?.database || !target.user) return null;
  return buildPoolConfig({ DATABASE_URL: override, DATABASE_SSL: env.TEK_DATABASE_SSL, DATABASE_CA_CERT: env.TEK_DATABASE_CA_CERT });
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
    await db.query("CREATE SCHEMA IF NOT EXISTS tek");
    await db.query("CREATE TABLE IF NOT EXISTS tek.schema_migrations(id text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())");
    const [legacy] = (await db.query<{ journal: boolean }>(
      "SELECT to_regclass('public.tek_migrations') IS NOT NULL AND to_regclass('tek.records') IS NOT NULL AS journal",
    )).rows;
    if (legacy?.journal) {
      await db.query(`INSERT INTO tek.schema_migrations(id,applied_at)
        SELECT id,applied_at FROM public.tek_migrations ON CONFLICT(id) DO NOTHING`);
    }
    const applied = await db.query<{ id: string }>("SELECT id FROM tek.schema_migrations");
    for (const migration of migrations) {
      if (applied.rows.some(row => row.id === migration.id)) continue;
      await db.query(migration.sql);
      await db.query("INSERT INTO tek.schema_migrations(id) VALUES ($1)", [migration.id]);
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
