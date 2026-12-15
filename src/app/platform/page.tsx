'use client';
import { useCallback, useEffect, useState } from 'react';
import { api, ApiError } from '@/lib/client';
import { formatMoney } from '@/lib/money';
import type { Costs } from '@/lib/costs';
import { Loading, Notice, Sheet, SignInNeeded, StaffBar } from '../ui';
import { CostSheet, Plans, SupportSheet, SuspendSheet, UsageSheet } from './more';

type B = { id: string; name: string; city: string; status: string; planId: string; trialEnds: string | null; paidUntil: string | null; orderUntil: string | null; late: boolean | null; tables: number; orders30: number; paid: number; owner: string; aiCap: number; aiQuestions: number; aiFailures: number; aiCents: number };
type Data = { costs: Costs | null; support: { businessId: string; until: string } | null; workerAge: number | null; alerts: number; ai: { ready: boolean; model: string }; plans: { id: string; name: string; price: number; maxTables: number }[]; businesses: B[] };

export default function Platform() {
  const [d, setD] = useState<Data | null>(null), [err, setErr] = useState<ApiError | null>(null);
  const [msg, setMsg] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null), [add, setAdd] = useState(false), [pay, setPay] = useState<B | null>(null), [more, setMore] = useState<{ what: 'usage' | 'support' | 'suspend'; b: B } | null>(null);
  const load = useCallback(() => api<Data>('platform').then(setD, setErr), []);
  useEffect(() => { void load(); }, [load]);
  const act = async (fn: () => Promise<unknown>, text: string) => { try { await fn(); setMsg({ kind: 'ok', text }); await load(); } catch (e) { setMsg({ kind: 'error', text: (e as Error).message }); } };
  if (err && !d) return <SignInNeeded code={err.code} message={err.message} />;
  if (!d) return <Loading />;
  return (
    <div className="min-h-dvh">
      <StaffBar title="TableLoop platform" sub={`${d.businesses.length} restaurants`} />
      <main className="mx-auto grid max-w-6xl gap-5 p-4 sm:p-6">
        {msg && <Notice kind={msg.kind}>{msg.text}</Notice>}
        {(d.workerAge === null || d.workerAge > 120) && <Notice kind="error">The reminder worker is not running. No reminders go out until it is started again.</Notice>}
        {d.alerts > 0 && <Notice>{d.alerts} open alert{d.alerts === 1 ? '' : 's'} across restaurants. Each owner sees theirs under Messages.</Notice>}
        {d.support && <Notice>You are looking at {d.businesses.find(b => b.id === d.support!.businessId)?.name}. <a className="underline" href="/admin">Open their admin</a> <button className="underline" onClick={() => void act(() => api('platform/support/end', {}), 'Support access ended.')}>Stop now</button></Notice>}
        <div className="flex items-center justify-between"><h2 className="text-3xl">Restaurants</h2><button className="btn-accent" onClick={() => setAdd(true)}>Add a restaurant</button></div>
        <div className="overflow-x-auto"><table className="w-full min-w-3xl text-left"><thead className="text-sm text-muted"><tr>{['Restaurant', 'Status', 'Plan', 'Tables', 'Orders, 30 days', 'Paid so far', 'AI help this month', ''].map(h => <th key={h} className="py-2 pr-4 font-semibold">{h}</th>)}</tr></thead>
          <tbody className="divide-y divide-line">{d.businesses.map(b => <tr key={b.id}>
            <td className="py-3 pr-4"><b>{b.name}</b><span className="block text-sm text-muted">{b.city} · {b.owner}</span></td>
            <td className="pr-4"><span className={`chip capitalize ${b.status === 'suspended' ? 'bg-danger-soft text-danger' : b.status === 'trial' ? 'bg-citrus-soft' : 'bg-olive-soft text-olive'}`}>{b.status}</span>{b.late && b.status !== 'suspended' && <span className="chip ml-1 bg-danger-soft text-danger">Payment due</span>}<span className="num block whitespace-nowrap text-sm text-muted">{b.status === 'suspended' ? b.orderUntil && `orders to ${b.orderUntil}` : b.paidUntil ? `paid to ${b.paidUntil}` : b.trialEnds && `to ${b.trialEnds}`}</span></td>
            <td className="pr-4"><select aria-label={`Plan for ${b.name}`} className="field w-auto" value={b.planId} onChange={e => void act(() => api(`platform/businesses/${b.id}`, { planId: e.target.value }, 'PATCH'), `Plan changed for ${b.name}.`)}>{d.plans.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select></td>
            <td className="num pr-4">{b.tables}</td><td className="num pr-4">{b.orders30}</td><td className="num pr-4">{formatMoney(b.paid)}</td>
            <td className="pr-4"><AiCap key={b.aiCap} b={b} save={cents => void act(() => api(`platform/businesses/${b.id}`, { aiCapCents: cents }, 'PATCH'), cents ? `${b.name} can use up to $${(cents / 100).toFixed(2)} of AI help a month.` : `AI help is off for ${b.name}.`)} /></td>
            <td className="py-3"><div className="ml-auto flex w-72 flex-wrap justify-end gap-2"><button className="btn-line" onClick={() => setMore({ what: 'usage', b })}>Usage</button><button className="btn-line" onClick={() => setMore({ what: 'support', b })}>Support</button><button className="btn-line" onClick={() => setPay(b)}>Record payment</button>{b.status === 'suspended'
              ? <button className="btn-main" onClick={() => void act(() => api(`platform/businesses/${b.id}`, { status: 'active' }, 'PATCH'), `${b.name} is active again.`)}>Restore</button>
              : <button className="btn-danger" onClick={() => setMore({ what: 'suspend', b })}>Suspend</button>}</div></td></tr>)}</tbody></table></div>
        <p className="text-sm text-muted">{d.ai.ready ? `AI help is connected (${d.ai.model}). It is asked only when the free assistant is unsure, and it stops at the limit.` : 'AI help is not connected. Every restaurant uses the free offline assistant, whatever limit you set here.'}</p>
        <div className="mt-6 grid gap-10"><Plans plans={d.plans} act={act} /><CostSheet saved={d.costs} act={act} /></div>
      </main>
      {add && <AddForm plans={d.plans} onClose={() => setAdd(false)} onDone={n => { setAdd(false); setMsg({ kind: 'ok', text: `${n} is ready. The owner can sign in, set tax rates and add the menu.` }); void load(); }} />}
      {more?.what === 'usage' && <UsageSheet b={more.b} onClose={() => setMore(null)} />}{more?.what === 'support' && <SupportSheet b={more.b} onClose={() => setMore(null)} />}{more?.what === 'suspend' && <SuspendSheet b={more.b} onClose={() => setMore(null)} act={act} />}
      {pay && <PayForm price={d.plans.find(p => p.id === pay.planId)?.price ?? 0} b={pay} onClose={() => setPay(null)} onDone={() => { setPay(null); setMsg({ kind: 'ok', text: 'Payment recorded.' }); void load(); }} />}
    </div>
  );
}

function AiCap({ b, save }: { b: B; save: (cents: number) => void }) {
  const [v, setV] = useState(String(b.aiCap / 100)), cents = Math.round(Number(v) * 100), ok = v.trim() !== '' && cents >= 0 && cents <= 100_000;
  return <form className="flex items-center gap-2" onSubmit={e => { e.preventDefault(); if (ok) save(cents); }}><label className="flex items-center gap-1"><span>$</span><input className="field num w-20" inputMode="decimal" aria-label={`Monthly AI limit for ${b.name} in US dollars`} value={v} onChange={e => setV(e.target.value)} /></label>{ok && cents !== b.aiCap ? <button className="btn-main">Save</button> : <span className="num text-sm text-muted">{b.aiCap ? `$${(b.aiCents / 100).toFixed(2)} used, ${b.aiQuestions} asked${b.aiFailures ? `, ${b.aiFailures} failed` : ''}` : 'Off'}</span>}</form>;
}

function AddForm({ plans, onClose, onDone }: { plans: Data['plans']; onClose: () => void; onDone: (n: string) => void }) {
  const [f, set] = useState({ name: '', city: 'Multan', planId: plans[0].id, tables: '10', ownerName: '', ownerEmail: '', ownerPassword: '' }), [err, setErr] = useState('');
  const i = (k: keyof typeof f, label: string, extra: object = {}) => <label><span className="label">{label}</span><input className="field" required value={f[k]} onChange={e => set({ ...f, [k]: e.target.value })} {...extra} /></label>;
  return <Sheet title="Add a restaurant" onClose={onClose}><form className="grid gap-3 sm:grid-cols-2" onSubmit={async e => { e.preventDefault(); setErr(''); try { await api('platform/businesses', { ...f, tables: Number(f.tables) }); onDone(f.name); } catch (x) { setErr((x as Error).message); } }}>
    {i('name', 'Restaurant name')}{i('city', 'City')}<label><span className="label">Plan</span><select className="field" value={f.planId} onChange={e => set({ ...f, planId: e.target.value })}>{plans.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>{i('tables', 'Number of tables', { type: 'number', min: 1, max: 200 })}{i('ownerName', 'Owner name')}{i('ownerEmail', 'Owner email', { type: 'email', autoComplete: 'off' })}{i('ownerPassword', 'First password', { type: 'password', minLength: 8, autoComplete: 'new-password' })}
    {err && <div className="sm:col-span-2"><Notice kind="error">{err}</Notice></div>}<button className="btn-accent sm:col-span-2">Create restaurant</button></form></Sheet>;
}

function PayForm({ b, price, onClose, onDone }: { b: B; price: number; onClose: () => void; onDone: () => void }) {
  const [months, setMonths] = useState('1'), [amount, setAmount] = useState(''), [method, setMethod] = useState('bank'), [note, setNote] = useState(''), [err, setErr] = useState('');
  return <Sheet title={`Payment from ${b.name}`} onClose={onClose}><form className="grid gap-3" onSubmit={async e => { e.preventDefault(); setErr(''); try { await api(`platform/businesses/${b.id}/payments`, { amount: Math.round(Number(amount) * 100), method, note, months: Number(months) }); onDone(); } catch (x) { setErr((x as Error).message); } }}>
    <label><span className="label">Pays for</span><select className="field" value={months} onChange={e => setMonths(e.target.value)}>{[1, 2, 3, 6, 12].map(m => <option key={m} value={m}>{m} month{m === 1 ? '' : 's'} (plan price {formatMoney(price * m)})</option>)}</select></label>
    <label><span className="label">Amount (Rs)</span><input className="field num" required inputMode="decimal" value={amount} onChange={e => setAmount(e.target.value)} /></label>
    <label><span className="label">Received by</span><select className="field" value={method} onChange={e => setMethod(e.target.value)}><option value="bank">Bank transfer</option><option value="wallet">Mobile wallet</option><option value="cash">Cash</option></select></label>
    <label><span className="label">Note (optional)</span><input className="field" value={note} onChange={e => setNote(e.target.value)} /></label>
    {err && <Notice kind="error">{err}</Notice>}<p className="text-sm text-muted">This also starts the restaurant again if it was suspended.</p><button className="btn-accent">Record payment</button></form></Sheet>;
}
