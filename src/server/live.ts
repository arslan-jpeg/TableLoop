import pg from 'pg';
import { dbConfig } from './db';
type Sub = { businessId: string; seatingId?: string; send: () => void };
const g = globalThis as unknown as { __tl_live?: { subs: Set<Sub>; client?: pg.Client; starting?: Promise<void> } };
const st = (g.__tl_live ??= { subs: new Set() });

async function connect() {
  const c = new pg.Client({ ...dbConfig, user: 'postgres', password: process.env.DB_ADMIN_PASSWORD ?? 'local-dev-only' });
  const lost = () => { if (st.client === c) { st.client = undefined; st.starting = undefined; setTimeout(() => { if (st.subs.size) void ensure(); }, 2000); } };
  c.on('error', lost); c.on('end', lost);
  c.on('notification', m => {
    const [b, s] = (m.payload ?? '').split('|');
    for (const x of st.subs) if (x.businessId === b && (!x.seatingId || !s || x.seatingId === s)) x.send();
  });
  await c.connect();
  st.client = c;
  await c.query('listen tableloop');
  for (const x of st.subs) x.send();
}
const ensure = () => (st.starting ??= connect().catch(() => { st.starting = undefined; }));

export function liveStream(businessId: string, seatingId: string | undefined, signal: AbortSignal) {
  const enc = new TextEncoder();
  return new ReadableStream({
    start(ctl) {
      const write = (s: string) => { try { ctl.enqueue(enc.encode(s)); } catch { stop(); } };
      const sub: Sub = { businessId, seatingId, send: () => write('data: change\n\n') };
      const beat = setInterval(() => write(': beat\n\n'), 15000);
      const stop = () => { clearInterval(beat); st.subs.delete(sub); try { ctl.close(); } catch {} };
      st.subs.add(sub);
      void ensure();
      write('retry: 2000\ndata: hello\n\n');
      signal.addEventListener('abort', stop);
    },
  });
}
