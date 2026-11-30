import { readdirSync, readFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';

export interface Db {
  query<T = any>(sql: string, params?: unknown[]): Promise<T[]>;
  one<T = any>(sql: string, params?: unknown[]): Promise<T | undefined>;
  tx<T>(fn: (db: Db) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

/** Real Postgres (Supabase etc.) when DATABASE_URL is set; embedded PGlite otherwise. */
export async function openDb(opts: { databaseUrl?: string; pgliteDir?: string }): Promise<Db> {
  if (opts.databaseUrl) {
    const { default: pg } = await import('pg');
    const ssl = /sslmode=require|supabase\.co|neon\.tech/.test(opts.databaseUrl) ? { rejectUnauthorized: false } : undefined;
    const pool = new pg.Pool({ connectionString: opts.databaseUrl, ssl, max: 10 });
    const wrap = (client: { query: (s: string, p?: unknown[]) => Promise<{ rows: any[] }> }): Db => ({
      query: async (s, p) => (await client.query(s, p as any[])).rows,
      one: async (s, p) => (await client.query(s, p as any[])).rows[0],
      tx: async () => { throw new Error('nested tx'); },
      close: async () => {},
    });
    const db: Db = {
      ...wrap(pool),
      tx: async (fn) => {
        const c = await pool.connect();
        try {
          await c.query('begin');
          const r = await fn(wrap(c));
          await c.query('commit');
          return r;
        } catch (e) {
          await c.query('rollback');
          throw e;
        } finally {
          c.release();
        }
      },
      close: () => pool.end(),
    };
    return db;
  }
  const { PGlite } = await import('@electric-sql/pglite');
  const dir = opts.pgliteDir ?? './data/pglite';
  if (!dir.startsWith('memory://')) mkdirSync(dir, { recursive: true });
  const pg = new PGlite(dir);
  // PGlite is single-connection; serialise transactions so they never interleave.
  let chain: Promise<unknown> = Promise.resolve();
  const wrap = (q: { query: (s: string, p?: unknown[]) => Promise<{ rows: any[] }> }): Db => ({
    query: async (s, p) => (await q.query(s, p as any[])).rows,
    one: async (s, p) => (await q.query(s, p as any[])).rows[0],
    tx: async () => { throw new Error('nested tx'); },
    close: async () => {},
  });
  return {
    ...wrap(pg),
    tx: (fn) => {
      const run = chain.then(() => pg.transaction((t) => fn(wrap(t))));
      chain = run.catch(() => {});
      return run;
    },
    close: () => pg.close(),
  };
}

export async function migrate(db: Db, dir = join(process.cwd(), 'migrations')) {
  await db.query('create table if not exists schema_migrations (name text primary key, applied_at timestamptz not null default now())');
  const done = new Set((await db.query<{ name: string }>('select name from schema_migrations')).map((r) => r.name));
  for (const file of readdirSync(dir).filter((f) => f.endsWith('.sql')).sort()) {
    if (done.has(file)) continue;
    const sql = readFileSync(join(dir, file), 'utf8');
    await db.tx(async (t) => {
      for (const stmt of splitSql(sql)) await t.query(stmt);
      await t.query('insert into schema_migrations(name) values ($1)', [file]);
    });
  }
}

function splitSql(sql: string): string[] {
  return sql
    .split('\n')
    .filter((l) => !l.trim().startsWith('--'))
    .join('\n')
    .split(/;\s*$/m)
    .map((s) => s.trim())
    .filter(Boolean);
}
