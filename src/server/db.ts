import pg from 'pg';

pg.types.setTypeParser(20, Number);    // bigint (sums and counts)
pg.types.setTypeParser(1082, v => v);  // keep dates as YYYY-MM-DD

const base = {
  host: process.env.DB_HOST ?? '127.0.0.1', port: Number(process.env.DB_PORT ?? 54329),
  database: process.env.DB_NAME ?? 'tableloop_demo',
};
const make = () => ({
  app: new pg.Pool({ ...base, user: 'tableloop_app', password: process.env.DB_APP_PASSWORD ?? 'local-dev-only', max: 10 }),
  admin: new pg.Pool({ ...base, user: 'postgres', password: process.env.DB_ADMIN_PASSWORD ?? 'local-dev-only', max: 5 }),
});
const g = globalThis as unknown as { __tl_db?: ReturnType<typeof make> };
const pools = (g.__tl_db ??= make());
// A dropped idle connection is replaced on the next request. Without this handler it would stop the server.
for (const p of Object.values(pools)) if (!p.listenerCount('error')) p.on('error', e => console.error('database connection lost:', (e as { code?: string }).code ?? e.message));
export const dbConfig = base;

export type Q = { query: <R = any>(sql: string, params?: unknown[]) => Promise<{ rows: R[]; rowCount: number | null }> };

async function tx<T>(pool: pg.Pool, setup: (c: pg.PoolClient) => Promise<unknown>, fn: (q: Q) => Promise<T>): Promise<T> {
  const c = await pool.connect();
  try {
    await c.query('begin');
    await setup(c);
    const r = await fn(c as unknown as Q);
    await c.query('commit');
    return r;
  } catch (e) {
    await c.query('rollback').catch(() => {});
    throw e;
  } finally { c.release(); }
}

/** Everything a restaurant or guest does runs here. Row policies hide all other restaurants. */
export const tenantTx = <T>(businessId: string, fn: (q: Q) => Promise<T>) =>
  tx(pools.app, c => c.query(`select set_config('app.business_id', $1, true)`, [businessId]), fn);

/** Only for sign-in, table-link lookup and platform administration. */
export const adminTx = <T>(fn: (q: Q) => Promise<T>) => tx(pools.admin, async () => {}, fn);

export const closeDb = () => Promise.all([pools.app.end(), pools.admin.end()]);
