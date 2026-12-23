import { readFileSync } from "node:fs";
import { config } from "./config.ts";

export type Row = Record<string, any>;
interface Db {
  query(sql: string, params?: unknown[]): Promise<{ rows: Row[] }>;
  close(): Promise<void>;
}

let db: Db;
/** Queries sent so far. A test uses it to prove that an idle poll sends none. */
export const dbStats = { queries: 0 };

export async function initDb(opts: { memory?: boolean } = {}) {
  const schema = readFileSync(new URL("./schema.sql", import.meta.url), "utf8");
  if (config.databaseUrl && !opts.memory) {
    const { default: pg } = await import("pg");
    const pool = new pg.Pool({ connectionString: config.databaseUrl, max: 5 });
    pool.on("error", (e) => console.error("db connection lost:", e.message)); // Neon drops idle connections
    await pool.query(schema);
    db = { query: (s, p) => pool.query(s, p as any[]), close: () => pool.end() };
  } else {
    const { PGlite } = await import("@electric-sql/pglite");
    const lite = opts.memory ? new PGlite() : new PGlite(config.pgliteDir);
    await lite.exec(schema);
    db = { query: (s, p) => lite.query(s, p) as Promise<{ rows: Row[] }>, close: () => lite.close() };
  }
}

export const closeDb = () => db.close();
export const all = async <T = Row>(sql: string, params: unknown[] = []) => { dbStats.queries++; return (await db.query(sql, params)).rows as T[]; };
export const one = async <T = Row>(sql: string, params: unknown[] = []) => (await all<T>(sql, params))[0] ?? null;
