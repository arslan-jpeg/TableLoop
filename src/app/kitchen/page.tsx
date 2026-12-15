'use client';
import { useEffect, useRef, useState } from 'react';
import { api, minutes, useLive, useNow } from '@/lib/client';
import { Loading, Notice, Sheet, SignInNeeded, StaffBar } from '../ui';

type Order = { id: string; number: number; status: string; table: string; guest: string | null; note: string; allergyNote: string; createdAt: string; posEnteredAt: string | null; lines: { id: string; name: string; qty: number; options: { name: string }[] }[] };
const COLS = [
  { status: 'submitted', title: 'New', next: 'accepted', action: 'Accept' },
  { status: 'accepted', title: 'To cook', next: 'preparing', action: 'Start cooking' },
  { status: 'preparing', title: 'Cooking', next: 'ready', action: 'Ready' },
  { status: 'ready', title: 'Ready to serve', next: 'served', action: 'Served' },
];
const REASONS = ['An item has run out', 'The kitchen is closing', 'Please speak to our staff'];

export default function Kitchen() {
  const { data, error, online, reload } = useLive<{ business: string; role: string; posMode: string; orders: Order[] }>('staff/orders', 'staff');
  const [sound, setSound] = useState(false), [err, setErr] = useState(''), [busy, setBusy] = useState('');
  const [reject, setReject] = useState<Order | null>(null);
  const audio = useRef<AudioContext | null>(null);
  const now = useNow();
  const waiting = data?.orders.filter(o => o.status === 'submitted').length ?? 0;

  // Keeps ringing until every new order is accepted or rejected.
  useEffect(() => {
    if (!sound || !waiting) return;
    const ring = () => {
      const a = audio.current; if (!a) return;
      [0, .22].forEach((d, i) => { const o = a.createOscillator(), g = a.createGain(); o.frequency.value = i ? 1175 : 880; g.gain.setValueAtTime(.25, a.currentTime + d); g.gain.exponentialRampToValueAtTime(.001, a.currentTime + d + .2); o.connect(g).connect(a.destination); o.start(a.currentTime + d); o.stop(a.currentTime + d + .21); });
    };
    ring(); const t = setInterval(ring, 4000); return () => clearInterval(t);
  }, [sound, waiting]);

  const move = async (o: Order, status: string, reason = '') => {
    setBusy(o.id); setErr('');
    try { await api(`staff/orders/${o.id}/status`, { status, reason }, 'PATCH'); } catch (e) { setErr((e as Error).message); }
    await reload(); setBusy('');
  };
  if (error && !data) return <SignInNeeded code={error.code} message={error.message} />;
  if (!data) return <Loading />;
  return (
    <div className="min-h-dvh">
      <StaffBar title="Kitchen" sub={data.business} role={data.role}>
        <button className={`no-print ${sound ? 'btn border border-cream/40' : 'btn-accent'}`} onClick={() => { audio.current ??= new AudioContext(); void audio.current.resume(); setSound(!sound); }}>{sound ? 'Sound is on' : 'Turn on sound'}</button>
        <button className="btn border border-cream/40" onClick={() => print()}>Print open orders</button>
      </StaffBar>
      <div className="grid gap-2 px-4 pt-4 empty:hidden">
        {!online && <Notice kind="error">Connection lost. New orders may not appear. Check the Wi-Fi and use the printed list until this message goes away.</Notice>}
        {err && <Notice kind="error">{err}</Notice>}
      </div>
      <main className="grid items-start gap-4 p-4 md:grid-cols-2 xl:grid-cols-4">
        {COLS.map(c => {
          const list = data.orders.filter(o => o.status === c.status);
          return (
            <section key={c.status}>
              <h2 className="mb-3 flex items-center gap-2 text-2xl">{c.title}<span className={`num chip text-sm ${c.status === 'submitted' && list.length ? 'bg-citrus' : 'bg-line'}`}>{list.length}</span></h2>
              <div className="grid gap-3">
                {!list.length && <p className="rounded-2xl border border-dashed border-line p-5 text-center text-muted">{c.status === 'submitted' ? 'No new orders' : 'Nothing here'}</p>}
                {list.map(o => {
                  const age = minutes(o.createdAt, now);
                  return (
                    <article key={o.id} className={`rounded-2xl border-2 bg-paper p-4 ${c.status === 'submitted' ? 'border-citrus' : 'border-line'}`}>
                      <div className="flex items-start justify-between"><p><span className="text-sm text-muted">Table</span> <b className="num font-display text-4xl font-normal leading-none">{o.table}</b></p>
                        <p className="text-right text-sm text-muted"><span className="num">#{o.number}</span><br /><b className={`num text-base ${age >= 20 ? 'text-danger' : 'text-ink'}`}>{age} min</b></p></div>
                      {o.allergyNote && <p dir="auto" className="mt-3 rounded-lg bg-danger px-3 py-2 font-bold text-white">ALLERGY: {o.allergyNote}</p>}
                      <ul className="mt-3 grid gap-2 text-lg leading-snug">{o.lines.map(l => <li key={l.id} className="flex gap-2"><b className="num w-8 shrink-0">{l.qty}×</b><span><b>{l.name}</b>{l.options.length > 0 && <span className="block text-base">{l.options.map(x => x.name).join(', ')}</span>}</span></li>)}</ul>
                      {o.note && <p dir="auto" className="mt-3 rounded-lg bg-citrus-soft px-3 py-2">{o.note}</p>}
                      <div className="no-print mt-4 flex gap-2">
                        <button className="btn-main min-h-13 flex-1 text-lg" disabled={busy === o.id} onClick={() => void move(o, c.next)}>{c.action}</button>
                        {c.status === 'submitted' && <button className="btn-danger" disabled={busy === o.id} onClick={() => setReject(o)}>Reject</button>}
                      </div>
                    </article>
                  );
                })}
              </div>
            </section>
          );
        })}
      </main>
      {reject && <Sheet title={`Reject order #${reject.number}?`} onClose={() => setReject(null)}><p className="mb-4 text-muted">The guest will see this reason on their phone.</p><div className="grid gap-2">{REASONS.map(r => <button key={r} className="btn-danger" onClick={() => { void move(reject, 'rejected', r); setReject(null); }}>{r}</button>)}</div></Sheet>}
    </div>
  );
}
