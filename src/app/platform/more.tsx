'use client';
import { useEffect, useState } from 'react';
import { api } from '@/lib/client';
import { formatMoney } from '@/lib/money';
import { monthly, PRICES, VOLUMES, type Costs } from '@/lib/costs';
import { Loading, Notice, Sheet } from '../ui';

export type Plan = { id: string; name: string; price: number; maxTables: number };
type Act = (fn: () => Promise<unknown>, done: string) => Promise<unknown>;
const num = (s: string) => (/^\d+(\.\d+)?$/.test(s.trim()) ? Number(s) : undefined);

export function Plans({ plans, act }: { plans: Plan[]; act: Act }) {
  return <section className="grid gap-3"><h2 className="text-3xl">Plans</h2><p className="text-muted">These prices are placeholders until you set your own. A new price applies to the next payment you record.</p><ul className="divide-y divide-line">{plans.map(p => <PlanRow key={`${p.id}${p.price}${p.maxTables}`} p={p} act={act} />)}</ul></section>;
}
function PlanRow({ p, act }: { p: Plan; act: Act }) {
  const [price, setPrice] = useState(String(p.price / 100)), [max, setMax] = useState(String(p.maxTables)), same = price === String(p.price / 100) && max === String(p.maxTables);
  return <li><form className="flex flex-wrap items-end gap-3 py-3" onSubmit={e => { e.preventDefault(); void act(() => api(`platform/plans/${p.id}`, { price: Math.round(num(price)! * 100), maxTables: num(max) }, 'PATCH'), `${p.name} plan saved.`); }}><b className="min-w-24 flex-1 self-center">{p.name}</b>
    <label className="w-36"><span className="label">Rs a month</span><input className="field num" inputMode="numeric" value={price} onChange={e => setPrice(e.target.value)} /></label><label className="w-28"><span className="label">Most tables</span><input className="field num" inputMode="numeric" value={max} onChange={e => setMax(e.target.value)} /></label><button className="btn-line" disabled={same || num(price) === undefined || !num(max)}>Save</button></form></li>;
}

/** What it costs to run the service, and what is left. Blank prices are shown as unknown, never as zero. */
export function CostSheet({ saved, act }: { saved: Costs | null; act: Act }) {
  const show = (o: Partial<Record<string, number>> | undefined) => Object.fromEntries(Object.entries(o ?? {}).map(([k, v]) => [k, String(v)]));
  const [prices, setPrices] = useState<Record<string, string>>(show(saved?.prices)), [volumes, setVolumes] = useState<Record<string, string>>({ ...Object.fromEntries(Object.entries(VOLUMES).map(([k, v]) => [k, String(v[1])])), ...show(saved?.volumes) }), [retry, setRetry] = useState(String(saved?.retry ?? 5));
  const read = (o: Record<string, string>) => Object.fromEntries(Object.entries(o).flatMap(([k, v]) => (num(v) === undefined ? [] : [[k, num(v)!]])));
  const c = { prices: read(prices), volumes: read(volumes), retry: num(retry) ?? 0 } as Costs, rows = [1, 10, 50].map(n => ({ n, ...monthly(c, n) })), unknown = rows[0].unknown;
  const bad = [...Object.values(prices), ...Object.values(volumes)].some(v => v.trim() && num(v) === undefined);
  const price = (k: string, label: string) => <label key={k}><span className="label">{label}</span><input className="field num" inputMode="decimal" placeholder="Not known yet" value={prices[k] ?? ''} onChange={e => setPrices({ ...prices, [k]: e.target.value })} /></label>;
  const money = (v: number | null) => (v === null ? '—' : formatMoney(Math.round(v) * 100));
  return <section className="grid gap-5"><div><h2 className="text-3xl">What it costs you each month</h2><p className="text-muted">Type the prices your providers give you, in rupees. Leave a price empty if you do not know it yet.</p></div>
    <form className="grid gap-5" onSubmit={e => { e.preventDefault(); void act(() => api('platform/costs', c, 'PATCH'), 'Costs saved.'); }}>
      <fieldset className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3"><legend className="mb-2 font-semibold">Prices</legend>{price('subscription', 'A restaurant pays you, a month')}{Object.entries(PRICES).map(([k, v]) => price(k, v[0]))}{price('setup', 'One-time setup for a restaurant')}</fieldset>
      <fieldset className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5"><legend className="mb-2 font-semibold">Use by one restaurant in a month</legend>{Object.entries(VOLUMES).map(([k, v]) => <label key={k}><span className="label">{v[0]}</span><input className="field num" inputMode="numeric" value={volumes[k] ?? ''} onChange={e => setVolumes({ ...volumes, [k]: e.target.value })} /></label>)}<label><span className="label">Extra for retries, %</span><input className="field num" inputMode="decimal" value={retry} onChange={e => setRetry(e.target.value)} /></label></fieldset>
      <button className="btn-line w-fit" disabled={bad}>Save costs</button></form>
    <div className="overflow-x-auto"><table className="num w-full min-w-lg text-right"><thead className="text-sm text-muted"><tr><th className="py-2 text-left font-semibold">Restaurants</th><th className="font-semibold">They pay you</th><th className="font-semibold">You pay</th><th className="font-semibold">Left for you</th></tr></thead><tbody className="divide-y divide-line">{rows.map(r => <tr key={r.n}><td className="py-2 text-left">{r.n}</td><td>{money(r.income)}</td><td>{unknown.length ? `${money(r.cost)} + unknown` : money(r.cost)}</td><td className={`font-semibold ${!unknown.length && r.margin !== null && r.margin < 0 ? 'text-danger' : ''}`}>{unknown.length ? 'Not known yet' : money(r.margin)}</td></tr>)}</tbody></table></div>
    {unknown.length > 0 && <Notice>Missing prices: {unknown.join(', ')}. The total is too low until you fill them in.</Notice>}
    <p className="text-sm text-muted">This does not include your own time, tax or the one-time setup{num(prices.setup ?? '') !== undefined && <> ({formatMoney(num(prices.setup)! * 100)})</>}.</p></section>;
}

type Usage = { months: { month: string; scans: number; orders: number; joined: number; messages: number; messageCost: number; aiQuestions: number; aiCents: number }[]; payments: { id: string; amount: number; method: string; note: string; months: number; coversTo: string | null; at: string }[] };
export function UsageSheet({ b, onClose }: { b: { id: string; name: string }; onClose: () => void }) {
  const [u, setU] = useState<Usage | null>(null), [err, setErr] = useState('');
  useEffect(() => { api<Usage>(`platform/businesses/${b.id}/usage`).then(setU, e => setErr(e.message)); }, [b.id]);
  return <Sheet wide title={`Usage by ${b.name}`} onClose={onClose}>{!u ? err ? <Notice kind="error">{err}</Notice> : <Loading /> : <div className="grid gap-6">
    <div className="overflow-x-auto"><table className="num w-full min-w-xl text-right"><thead className="text-sm text-muted"><tr>{['Month', 'Scans', 'Orders', 'New members', 'Offers sent', 'Offer cost', 'AI questions', 'AI cost'].map((h, i) => <th key={h} className={`py-2 font-semibold ${i ? 'pl-3' : 'text-left'}`}>{h}</th>)}</tr></thead><tbody className="divide-y divide-line">{u.months.map(m => <tr key={m.month}><td className="py-2 text-left">{new Date(`${m.month}-15`).toLocaleDateString('en-GB', { month: 'short', year: 'numeric' })}</td><td>{m.scans}</td><td>{m.orders}</td><td>{m.joined}</td><td>{m.messages}</td><td>{formatMoney(m.messageCost)}</td><td>{m.aiQuestions}</td><td>${(m.aiCents / 100).toFixed(2)}</td></tr>)}</tbody></table></div>
    <section><h3 className="mb-2 font-semibold">Payments</h3>{!u.payments.length ? <p className="text-muted">No payments yet.</p> : <ul className="divide-y divide-line">{u.payments.map(p => <li key={p.id} className="flex flex-wrap justify-between gap-3 py-2"><span><b className="num">{formatMoney(p.amount)}</b> for {p.months} month{p.months === 1 ? '' : 's'}{p.note && <span className="text-muted"> · {p.note}</span>}</span><span className="num text-sm text-muted">{new Date(p.at).toLocaleDateString('en-GB')}{p.coversTo && `, covers to ${p.coversTo}`}</span></li>)}</ul>}</section>
    <p className="text-sm text-muted">You see only counts and costs here, no guests and no orders.</p></div>}</Sheet>;
}

export function SupportSheet({ b, onClose }: { b: { id: string; name: string }; onClose: () => void }) {
  const [reason, setReason] = useState(''), [minutes, setMinutes] = useState('30'), [err, setErr] = useState('');
  return <Sheet title={`Look at ${b.name}`} onClose={onClose}><form className="grid gap-4" onSubmit={async e => { e.preventDefault(); try { await api(`platform/businesses/${b.id}/support`, { reason, minutes: Number(minutes) }); location.href = '/admin'; } catch (x) { setErr((x as Error).message); } }}>
    <p>You can look at their admin screens but not change anything. It stops by itself, and the owner sees your reason in History.</p>
    <label><span className="label">Why do you need to look?</span><input className="field" required minLength={5} maxLength={200} value={reason} onChange={e => setReason(e.target.value)} /></label>
    <label><span className="label">For how long</span><select className="field" value={minutes} onChange={e => setMinutes(e.target.value)}><option value="15">15 minutes</option><option value="30">30 minutes</option><option value="60">1 hour</option></select></label>
    {err && <Notice kind="error">{err}</Notice>}<button className="btn-accent">Open their admin</button></form></Sheet>;
}

export function SuspendSheet({ b, onClose, act }: { b: { id: string; name: string }; onClose: () => void; act: Act }) {
  const [days, setDays] = useState('7');
  return <Sheet title={`Suspend ${b.name}?`} onClose={onClose}><form className="grid gap-4" onSubmit={e => { e.preventDefault(); void act(() => api(`platform/businesses/${b.id}`, { status: 'suspended', graceDays: Number(days) }, 'PATCH'), `${b.name} is suspended.`).then(onClose); }}>
    <p>Phone ordering and offers stop on the day you choose. The owner can still sign in, see guests and download records.</p>
    <label><span className="label">When should it stop?</span><select className="field" value={days} onChange={e => setDays(e.target.value)}><option value="0">Now</option><option value="3">After 3 days</option><option value="7">After 7 days</option><option value="14">After 14 days</option></select></label><button className="btn-danger">Suspend</button></form></Sheet>;
}
