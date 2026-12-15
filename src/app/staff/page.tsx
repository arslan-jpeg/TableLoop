'use client';
import { useCallback, useEffect, useState } from 'react';
import { api, minutes, useLive, useNow } from '@/lib/client';
import { formatMoney, PAYMENT_TYPES, type PaymentType } from '@/lib/money';
import type { daySummary, getBill } from '@/server/bills';
import { Loading, Notice, Sheet, SignInNeeded, StaffBar } from '../ui';
import { DayTable, PAY } from '../day';

type Bill = Awaited<ReturnType<typeof getBill>>;
type Day = Awaited<ReturnType<typeof daySummary>>;
type Tbl = { id: string; label: string; seatingId: string | null; status: string | null; since: string; guests: number; waiting: number; ready: number; subtotal: number };
type Help = { id: string; kind: 'help' | 'allergy' | 'bill' | 'split'; message: string; createdAt: string; seatingId: string; table: string; guest: string | null };
type Floor = { role: string; name: string; business: string; posMode: string; accepting: boolean; tables: Tbl[]; help: Help[] };
type Order = { id: string; number: number; status: string; posEnteredAt: string | null; guest: string | null; lines: { id: string; name: string; qty: number; total: number; options: { name: string }[] }[] };
const TILL = ['owner', 'manager', 'cashier'], BOSS = ['owner', 'manager'];
const helpText = (h: Help) => h.kind === 'help' ? 'needs help' : h.kind === 'bill' ? 'wants the bill' : h.kind === 'allergy' ? `asks about an allergy: “${h.message}”` : h.message.startsWith('equal:') ? `wants to split equally between ${h.message.slice(6)}` : 'wants each guest to pay their own';

export default function Staff() {
  const { data: f, error, online, reload } = useLive<Floor>('staff/floor', 'staff');
  const [open, setOpen] = useState<Tbl | null>(null);
  const [day, setDay] = useState(false), [err, setErr] = useState('');
  const now = useNow();
  if (error && !f) return <SignInNeeded code={error.code} message={error.message} />;
  if (!f) return <Loading />;
  const act = async (fn: () => Promise<unknown>) => { setErr(''); try { await fn(); } catch (e) { setErr((e as Error).message); } await reload(); };
  const live = open && f.tables.find(t => t.id === open.id);
  return (
    <div className="min-h-dvh">
      <StaffBar title="Tables" sub={`${f.business} · ${f.name}`} role={f.role}>{TILL.includes(f.role) && <button className="btn border border-cream/40" onClick={() => setDay(true)}>End of day</button>}</StaffBar>
      <main className="mx-auto grid max-w-6xl gap-5 p-4">
        {!online && <Notice kind="error">Connection lost. Trying again…</Notice>}
        {err && <Notice kind="error">{err}</Notice>}
        {f.help.length > 0 && <section aria-live="polite"><h2 className="mb-2 text-2xl">Guests waiting for you</h2><ul className="grid gap-2">{f.help.map(h => (
          <li key={h.id} className={`flex flex-wrap items-center gap-3 rounded-2xl px-4 py-3 ${h.kind === 'allergy' ? 'bg-danger-soft' : 'bg-citrus-soft'}`}><p className="min-w-0 flex-1" dir="auto"><b>Table {h.table}</b> {helpText(h)} <span className="num text-sm text-muted">{minutes(h.createdAt, now)} min</span></p>
            {(h.kind === 'bill' || h.kind === 'split') && <button className="btn-line" onClick={() => setOpen(f.tables.find(t => t.seatingId === h.seatingId) ?? null)}>Open bill</button>}
            <button className="btn-main" onClick={() => void act(() => api(`staff/assistance/${h.id}/done`, {}))}>Done</button></li>))}</ul></section>}
        <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
          {f.tables.map(t => {
            const busy = t.status === 'open', need = t.waiting > 0 || t.ready > 0;
            return (
              <li key={t.id}><button onClick={() => t.seatingId ? setOpen(t) : void act(() => api('staff/seatings', { tableId: t.id }))}
                className={`flex min-h-36 w-full flex-col items-start rounded-2xl border-2 p-4 text-left transition-colors ${need ? 'border-citrus bg-citrus-soft' : busy ? 'border-olive bg-olive-soft' : 'border-line bg-paper hover:border-olive'}`}>
                <span className="num font-display text-4xl leading-none">{t.label}</span>
                <span className="mt-auto text-sm">{t.waiting > 0 ? <b>{t.waiting} new order{t.waiting > 1 ? 's' : ''}</b> : t.ready > 0 ? <b>{t.ready} ready to serve</b> : busy ? 'Seated' : t.status === 'requested' ? 'Guest scanned' : <span className="text-muted">Free · tap to seat</span>}</span>
                {t.seatingId && <span className="num text-sm text-muted">{t.guests} phone{t.guests === 1 ? '' : 's'} · {minutes(t.since, now)} min</span>}
                {t.subtotal > 0 && <span className="num font-semibold">{formatMoney(t.subtotal)}</span>}
              </button></li>
            );
          })}
        </ul>
      </main>
      {live?.seatingId && <TableSheet key={live.seatingId} t={live} floor={f} onClose={() => setOpen(null)} reload={reload} />}
      {day && <DaySheet onClose={() => setDay(false)} />}
    </div>
  );
}

function TableSheet({ t, floor, onClose, reload }: { t: Tbl; floor: Floor; onClose: () => void; reload: () => Promise<void> }) {
  const [data, setData] = useState<{ bill: Bill; orders: Order[] } | null>(null);
  const [err, setErr] = useState(''), [ok, setOk] = useState(''), [busy, setBusy] = useState(false);
  const [people, setPeople] = useState(2), [items, setItems] = useState(false), [settle, setSettle] = useState<string | null>(null), [why, setWhy] = useState(false), [reward, setReward] = useState(''), [reason, setReason] = useState('');
  const load = useCallback(() => api(`staff/seatings/${t.seatingId}/bill`).then(setData, e => setErr(e.message)), [t.seatingId]);
  useEffect(() => { void load(); }, [load, floor]);
  const run = async (fn: () => Promise<unknown>, done = '') => {
    setBusy(true); setErr(''); setOk('');
    try { await fn(); setOk(done); return true; } catch (e) { setErr((e as Error).message); return false; } finally { await load(); await reload(); setBusy(false); }
  };
  const split = (plan: object) => run(() => api(`staff/seatings/${t.seatingId}/split`, plan)).then(() => setItems(false));
  const close = (r = '') => run(() => api(`staff/seatings/${t.seatingId}/close`, { reason: r })).then(x => { if (x) onClose(); else if (BOSS.includes(floor.role)) setWhy(true); });
  const status = (o: Order, s: string, r = '') => run(() => api(`staff/orders/${o.id}/status`, { status: s, reason: r }, 'PATCH'));
  const b = data?.bill, anyPaid = b?.checks.some(c => c.status !== 'open');
  const check = b?.checks.find(c => c.id === settle);
  return (
    <Sheet wide title={`Table ${t.label}`} onClose={onClose}>
      {!b ? (err ? <Notice kind="error">{err}</Notice> : <Loading />) : (
        <div className="grid gap-6">
          {err && <Notice kind="error">{err}</Notice>}{ok && <Notice kind="ok">{ok}</Notice>}
          <section><h3 className="mb-2 font-semibold">Orders</h3>
            {!data.orders.length && <p className="text-muted">No orders yet.</p>}
            <ul className="divide-y divide-line">{data.orders.map(o => (
              <li key={o.id} className="flex flex-wrap items-start gap-3 py-3">
                <div className="min-w-48 flex-1"><p className="text-sm text-muted"><span className="num">#{o.number}</span> · {o.guest} · <b className="capitalize text-ink">{o.status === 'submitted' ? 'new' : o.status}</b></p>{o.lines.map(l => <p key={l.id}><span className="num">{l.qty} ×</span> {l.name}{l.options.length > 0 && <span className="text-sm text-muted"> ({l.options.map(x => x.name).join(', ')})</span>}</p>)}</div>
                <div className="flex flex-wrap gap-2">
                  {o.status === 'submitted' && <button className="btn-accent" disabled={busy} onClick={() => void status(o, 'accepted')}>Accept</button>}
                  {o.status === 'ready' && <button className="btn-accent" disabled={busy} onClick={() => void status(o, 'served')}>Served</button>}
                  {floor.posMode === 'companion' && !['submitted', 'rejected', 'cancelled'].includes(o.status) && (o.posEnteredAt ? <span className="chip self-center bg-olive-soft text-olive">In POS ✓</span> : <button className="btn-line" disabled={busy} onClick={() => void run(() => api(`staff/orders/${o.id}/pos-entered`, {}))}>Mark entered in POS</button>)}
                  {['accepted', 'preparing', 'ready'].includes(o.status) && <button className="btn-danger" disabled={busy} onClick={() => { if (confirm(`Cancel order #${o.number}? The guest will be told.`)) void status(o, 'cancelled', 'Cancelled by staff'); }}>Cancel</button>}
                </div>
              </li>))}</ul></section>

          {b.referrals.map(r => <div key={r.id} className="flex flex-wrap items-center gap-3 rounded-xl border-2 border-citrus px-4 py-3"><p className="min-w-52 flex-1"><b>{r.inviter}</b> brought <b>{r.friend}</b>, a new guest. <span className="block text-sm text-muted">Check that both are sitting here. Each gets {r.percent}% off one main course.</span></p><button className="btn-accent" disabled={busy} onClick={() => void run(() => api(`staff/referrals/${r.id}/confirm`, { seatingId: t.seatingId }), 'Friend offer added to the bill.')}>Both are here</button></div>)}

          {(b.subtotal > 0 || b.benefits.length > 0) && <section className="border-t border-line pt-5">
            <div className="mb-3 flex items-baseline justify-between"><h3 className="font-semibold">Bill</h3><p>Subtotal <b className="num">{formatMoney(b.subtotal)}</b></p></div>
            {b.benefits.length > 0 && <ul className="mb-3 grid gap-2">{b.benefits.map(h => <li key={h.id} className="flex flex-wrap items-center gap-3 rounded-xl bg-citrus-soft px-4 py-2"><span className="flex-1"><b>{h.label}</b> for {h.guest}{h.amount > 0 ? <>: <span className="num">{formatMoney(h.amount)}</span> off {h.on}{floor.posMode === 'companion' && h.status === 'held' && <span className="block text-sm">Take the same discount off in your POS.</span>}</> : <span className="block text-sm">Waiting for the right dishes. No discount yet.</span>}</span>{h.status === 'held' ? <button className="btn-line" disabled={busy} onClick={() => void run(() => api(`staff/benefits/${h.id}/release`, {}), 'Reward removed. The guest keeps it.')}>Remove</button> : <span className="chip bg-olive-soft text-olive">Used ✓</span>}</li>)}</ul>}
            {b.checks.length > 0 && b.unassigned > 0 && <div className="mb-3"><Notice>{formatMoney(b.unassigned)} was ordered after the bill was made. Choose how to bill it below.</Notice></div>}
            {b.checks.length > 0 && <ul className="mb-4 grid gap-2 sm:grid-cols-2">{b.checks.map(c => (
              <li key={c.id} className={`rounded-2xl border-2 p-4 ${c.paid ? 'border-olive-soft bg-olive-soft' : 'border-line'}`}>
                <p className="font-semibold">{c.label}</p>
                {c.paid ? <><p className="text-sm"><span className="num">{formatMoney(c.paid.total)}</span> · {PAY[c.paymentType!]}{c.status === 'refunded' ? ' · Refunded' : ' · Paid ✓'}</p>{c.posInvoice && <p className="text-sm text-muted">POS invoice {c.posInvoice}</p>}
                  {c.status === 'paid' && BOSS.includes(floor.role) && <button className="min-h-11 text-sm text-danger underline" onClick={() => { const r = prompt('Why is this bill being refunded?'); if (r) void run(() => api(`staff/checks/${c.id}/refund`, { reason: r }), 'Refund recorded. Return the money to the guest.'); }}>Refund</button>}</>
                  : <><p className="num text-sm">Cash {formatMoney(c.options.cash.total)} · Card {formatMoney(c.options.card.total)}</p>{TILL.includes(floor.role) ? <button className="btn-main mt-3 w-full" onClick={() => setSettle(c.id)}>Take payment</button> : <p className="mt-2 text-sm text-muted">A cashier takes the payment.</p>}</>}
              </li>))}</ul>}
            {(b.unassigned > 0 || b.checks.some(c => c.status === 'open') || b.benefits.some(h => h.status === 'held' && h.amount > 0)) && (items ? <ItemSplit bill={b} onCancel={() => setItems(false)} onDone={parts => void split({ mode: 'items', parts })} /> : (
              <div className="flex flex-wrap items-center gap-2">
                <button className={b.checks.length ? 'btn-line' : 'btn-accent'} disabled={busy} onClick={() => void split({ mode: 'single' })}>{anyPaid ? 'One bill for the rest' : 'One bill'}</button>
                <span className="inline-flex items-center rounded-full border border-line bg-paper pl-1"><button className="size-11 text-2xl" aria-label="Fewer people" disabled={people <= 2} onClick={() => setPeople(people - 1)}>−</button><b className="num w-6 text-center">{people}</b><button className="size-11 text-2xl" aria-label="More people" disabled={people >= 30} onClick={() => setPeople(people + 1)}>+</button><button className="min-h-11 rounded-full px-4 font-semibold hover:bg-cream" disabled={busy} onClick={() => void split({ mode: 'equal', people })}>Split equally</button></span>
                <button className="btn-line" disabled={busy} onClick={() => void split({ mode: 'guest' })}>By guest</button>
                <button className="btn-line" disabled={busy} onClick={() => setItems(true)}>By item</button>
              </div>))}
          </section>}

          <form className="flex flex-wrap items-end gap-2 border-t border-line pt-5" onSubmit={e => { e.preventDefault(); void run(() => api('staff/rewards/reserve', { seatingId: t.seatingId, code: reward }), 'Reward added to this table.').then(x => { if (x) setReward(''); }); }}><label className="min-w-48 flex-1"><span className="label">Guest has a reward code?</span><input className="field num uppercase" autoComplete="off" placeholder="ABCDE 12345" maxLength={20} value={reward} onChange={e => setReward(e.target.value)} /></label><button className="btn-line" disabled={busy || reward.length < 4}>Add reward</button></form>
          <div className="border-t border-line pt-5">
            {why ? <form className="grid gap-3" onSubmit={e => { e.preventDefault(); void close(reason); }}><label><span className="label">Reason for closing with an unpaid bill</span><input className="field" required maxLength={200} value={reason} onChange={e => setReason(e.target.value)} /></label><button className="btn-danger" disabled={busy || !reason.trim()}>Close table unpaid</button></form>
              : <button className="btn-line w-full" disabled={busy} onClick={() => void close()}>Close table</button>}
          </div>
        </div>
      )}
      {check && b && <PaySheet check={check} bill={b} onClose={() => setSettle(null)} onPay={async body => {
        const r = await api<{ mismatch: boolean }>(`staff/checks/${check.id}/settle`, body);
        setSettle(null); setOk(r.mismatch ? 'Payment recorded. The POS total is different, so a manager should check it.' : 'Payment recorded.'); await load(); await reload();
      }} />}
    </Sheet>
  );
}

function ItemSplit({ bill, onCancel, onDone }: { bill: Bill; onCancel: () => void; onDone: (parts: string[][]) => void }) {
  const [n, setN] = useState(2), [own, setOwn] = useState<Record<string, number[]>>({});
  const open = new Set(bill.checks.filter(c => c.status === 'open').flatMap(c => c.parts.map(p => p.lineId)));
  const lines = bill.lines.filter(l => l.unassigned > 0 || open.has(l.id));
  return (
    <div className="grid gap-3">
      <p className="text-sm text-muted">Tap who pays for each item. Choose more than one to share it.</p>
      <ul className="divide-y divide-line">{lines.map(l => <li key={l.id} className="flex flex-wrap items-center gap-2 py-2"><span className="min-w-40 flex-1"><span className="num">{l.qty} ×</span> {l.name} <span className="num text-sm text-muted">{formatMoney(l.total)}</span></span>
        {Array.from({ length: n }, (_, i) => { const on = own[l.id]?.includes(i); return <button key={i} aria-pressed={!!on} aria-label={`Bill ${i + 1} pays for ${l.name}`} className={`num size-11 rounded-full border font-semibold ${on ? 'border-olive bg-olive text-cream' : 'border-line'}`} onClick={() => setOwn({ ...own, [l.id]: on ? own[l.id].filter(x => x !== i) : [...(own[l.id] ?? []), i] })}>{i + 1}</button>; })}</li>)}</ul>
      <div className="flex flex-wrap gap-2"><button className="btn-line" disabled={n >= 8} onClick={() => setN(n + 1)}>Add a bill</button><button className="btn-line ml-auto" onClick={onCancel}>Back</button>
        <button className="btn-accent" disabled={!Object.values(own).some(x => x.length)} onClick={() => onDone(Array.from({ length: n }, (_, i) => lines.filter(l => own[l.id]?.includes(i)).map(l => l.id)))}>Make these bills</button></div>
    </div>
  );
}

const toMinor = (s: string) => { const n = Math.round(Number(s.replace(/,/g, '')) * 100); return Number.isFinite(n) && n >= 0 ? n : null; };

function PaySheet({ check: c, bill, onClose, onPay }: { check: Bill['checks'][number]; bill: Bill; onClose: () => void; onPay: (b: object) => Promise<void> }) {
  const [type, setType] = useState<PaymentType>('cash'), [tip, setTip] = useState(''), [given, setGiven] = useState(''), [inv, setInv] = useState(''), [pos, setPos] = useState('');
  const [err, setErr] = useState(''), [busy, setBusy] = useState(false);
  const [guest, setGuest] = useState(c.guestId ?? bill.guests.find(g => !g.earned)?.id ?? '');
  const o = c.options[type], tipM = toMinor(tip || '0'), due = o.total + (tipM ?? 0), change = given ? (toMinor(given) ?? 0) - due : null, posM = pos ? toMinor(pos) : null;
  return (
    <Sheet title={c.label} onClose={onClose}>
      <div className="grid gap-4">
        <div className="grid grid-cols-2 gap-2" role="group" aria-label="Payment type">{PAYMENT_TYPES.map(p => <button key={p} aria-pressed={type === p} className={`min-h-14 rounded-xl border-2 font-semibold ${type === p ? 'border-olive bg-olive text-cream' : 'border-line'}`} onClick={() => setType(p)}>{PAY[p]}</button>)}</div>
        <div className="rounded-xl bg-cream p-4"><p className="flex justify-between"><span>Subtotal</span><span className="num">{formatMoney(o.subtotal)}</span></p>{o.fee > 0 && <p className="flex justify-between"><span>Service fee</span><span className="num">{formatMoney(o.fee)}</span></p>}<p className="flex justify-between"><span>Tax ({bill.rates[type] / 100}%)</span><span className="num">{formatMoney(o.tax)}</span></p><p className="mt-2 flex justify-between text-2xl font-bold"><span>Total</span><span className="num">{formatMoney(o.total)}</span></p></div>
        <div className="grid grid-cols-2 gap-3">
          <label><span className="label">Tip (Rs)</span><input className="field num" inputMode="decimal" value={tip} onChange={e => setTip(e.target.value)} /></label>
          {type === 'cash' && <label><span className="label">Cash given (Rs)</span><input className="field num" inputMode="decimal" value={given} onChange={e => setGiven(e.target.value)} /></label>}
        </div>
        {bill.guests.length > 0 && c.subtotal > 0 && <label><span className="label">Who earns the points?</span><select className="field" value={guest} onChange={e => setGuest(e.target.value)}><option value="">Nobody</option>{bill.guests.map(g => <option key={g.id} value={g.id}>{g.name} ({g.label}){g.earned ? ', already earned this visit' : ''}</option>)}</select></label>}
        {change !== null && type === 'cash' && <p className="text-lg font-semibold">{change < 0 ? `Still owed: ${formatMoney(-change)}` : `Change: ${formatMoney(change)}`}</p>}
        {bill.posMode === 'companion' && <div className="grid grid-cols-2 gap-3"><label><span className="label">POS invoice number</span><input className="field" maxLength={60} value={inv} onChange={e => setInv(e.target.value)} /></label><label><span className="label">POS total (Rs)</span><input className="field num" inputMode="decimal" value={pos} onChange={e => setPos(e.target.value)} /></label></div>}
        {posM !== null && posM !== o.total && <Notice>The POS total is different by {formatMoney(Math.abs(posM - o.total))}. You can continue, and a manager will see it.</Notice>}
        {bill.posMode === 'companion' && <p className="text-sm text-muted">The official tax invoice comes from your POS. This records the payment in TableLoop.</p>}
        {err && <Notice kind="error">{err}</Notice>}
        <button className="btn-accent min-h-14 text-lg" disabled={busy || tipM === null || (change !== null && type === 'cash' && change < 0)} onClick={async () => { setBusy(true); setErr(''); try { await onPay({ paymentType: type, tip: tipM, posInvoice: inv, posTotal: posM, expectedTotal: o.total, guestId: guest || null }); } catch (e) { setErr((e as Error).message); setBusy(false); } }}>Record {formatMoney(due)} paid</button>
      </div>
    </Sheet>
  );
}

function DaySheet({ onClose }: { onClose: () => void }) {
  const [d, setD] = useState<Day | null>(null), [counted, setCounted] = useState(''), [err, setErr] = useState('');
  useEffect(() => { api<Day>('staff/day').then(setD, e => setErr(e.message)); }, []);
  const c = toMinor(counted || 'x');
  return (
    <Sheet wide title="End of day" onClose={onClose}>
      {!d ? err ? <Notice kind="error">{err}</Notice> : <Loading /> : <div className="grid gap-5">
        <DayTable d={d} />
        <p className="flex justify-between border-t border-line pt-4 text-lg"><span>Cash that should be in the drawer, without the opening float</span><b className="num">{formatMoney(d.cashExpected)}</b></p>
        {d.closing && <Notice kind="ok">Last count: {formatMoney(d.closing.counted)} ({d.closing.counted === d.closing.expected ? 'exact' : `${formatMoney(Math.abs(d.closing.counted - d.closing.expected))} ${d.closing.counted > d.closing.expected ? 'over' : 'short'}`})</Notice>}
        <form className="flex flex-wrap items-end gap-3" onSubmit={async e => { e.preventDefault(); setErr(''); try { setD(await api('staff/cash-closings', { counted: c })); setCounted(''); } catch (x) { setErr((x as Error).message); } }}>
          <label className="flex-1"><span className="label">Cash counted (Rs)</span><input className="field num" inputMode="decimal" value={counted} onChange={e => setCounted(e.target.value)} /></label><button className="btn-main" disabled={c === null}>Save count</button></form>
        {err && <Notice kind="error">{err}</Notice>}
      </div>}
    </Sheet>
  );
}
