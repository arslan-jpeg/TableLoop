'use client';
import { useCallback, useEffect, useState } from 'react';
import { api, saveFile } from '@/lib/client';
import { formatMoney } from '@/lib/money';
import type { Menu } from '@/server/menu';
import { Loading, Notice, Sheet } from '../ui';

type S = { welcomeOn: boolean; cap: number; hours: number; emailClaims: boolean; pointsOn: boolean; perVisit: number; bonus: number; reviewUrl: string; referralOn: boolean; referralPercent: number; referralDays: number };
type Item = { id: string; dishId: string; name: string; points: number; dailyLimit: number | null; active: boolean };
type Guest = { id: string; name: string; contact: string; visits: number; last: string | null; points: number; reward: string | null };
type Data = {
  settings: S; catalog: Item[]; guests: Guest[]; feedback: { id: string; rating: number; comment: string; handled: boolean; at: string; table: string }[];
  numbers: { issued: number; redeemed: number; expired: number; visitors: number; returned: number; discounts: number; clicks: number };
  practice: { today: string; offset: number; inbox: { id: number; channel: string; masked: string; body: string; at: string; deliveryId: string | null }[] } | null;
};
type Act = (fn: () => Promise<unknown>, done: string) => Promise<boolean>;
export type LoyaltyTab = 'Rewards' | 'Guests' | 'Feedback' | 'Demo tools';

export function Loyalty({ tab, menu, act }: { tab: LoyaltyTab; menu: Menu; act: Act }) {
  const [d, setD] = useState<Data | null>(null), [err, setErr] = useState('');
  const load = useCallback(() => api<Data>('admin/loyalty').then(setD, e => setErr(e.message)), []);
  useEffect(() => { void load(); if (tab !== 'Demo tools') return; const t = setInterval(() => void load(), 2500); return () => clearInterval(t); }, [load, tab]);
  const go: Act = async (fn, done) => { const ok = await act(fn, done); await load(); return ok; };
  if (!d) return err ? <Notice kind="error">{err}</Notice> : <Loading />;
  if (tab === 'Rewards') return <Rewards key={JSON.stringify(d.settings)} d={d} menu={menu} act={go} />;
  if (tab === 'Guests') return <Guests d={d} act={go} />;
  if (tab === 'Feedback') return <>
    {!d.feedback.length && <p className="text-muted">No feedback yet. Guests are asked after their bill is paid.</p>}
    <ul className="divide-y divide-line">{d.feedback.map(f => <li key={f.id} className={`flex flex-wrap items-center gap-3 py-3 ${f.handled ? 'text-muted' : ''}`}><span className="text-xl text-citrus" aria-label={`${f.rating} of 5`}>{'★'.repeat(f.rating)}<span className="text-line">{'★'.repeat(5 - f.rating)}</span></span><span className="min-w-48 flex-1"><span dir="auto" className="block">{f.comment || 'No comment'}</span><span className="text-sm text-muted">Table {f.table} · {new Date(f.at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}</span></span>{f.rating <= 2 && !f.handled && <span className="chip bg-danger-soft text-danger">Needs attention</span>}{!f.handled && <button className="btn-line" onClick={() => void go(() => api(`admin/feedback/${f.id}/handled`, {}), 'Marked as handled.')}>Mark handled</button>}</li>)}</ul>
    <p className="num text-sm text-muted">Google review link opened {d.numbers.clicks} time{d.numbers.clicks === 1 ? '' : 's'}. TableLoop cannot see whether a review was posted.</p>
  </>;
  const p = d.practice;
  if (!p) return null;
  return <>
    <section className="grid gap-3"><h2 className="text-2xl">Demo date</h2><p className="text-lg">TableLoop thinks today is <b>{new Date(`${p.today}T12:00`).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}</b></p><p className="text-muted">Move forward to show a guest returning on a later visit. Reminders due on the way appear in the inbox below. Messages go out from 10am to 6pm, so in the evening press Next day once more. This changes reward dates and daily sales only.</p>
      <div className="flex flex-wrap gap-2"><button className="btn-accent" onClick={() => void go(() => api('admin/demo-clock', { days: 1 }), 'Moved forward one day.')}>Next day</button><button className="btn-line" onClick={() => void go(() => api('admin/demo-clock', { days: 7 }), 'Moved forward one week.')}>Next week</button><button className="btn-line" disabled={!p.offset} onClick={() => void go(() => api('admin/demo-clock', { days: null }), 'Back to the real date.')}>Back to today</button></div></section>
    <section className="grid gap-3"><h2 className="text-2xl">Sample month</h2><p className="text-muted">Adds 30 days of made-up bills and guests, so Reports has something to show. To remove them, close TableLoop and run Reset Demo.</p><button className="btn-line w-fit" onClick={() => void go(() => api('admin/sample-history', {}), 'Sample month added. Open Reports to see it.')}>Add a sample month</button></section>
    <section><h2 className="text-2xl">Practice inbox</h2><p className="mb-3 text-muted">Nothing is really sent. These are the messages a guest would receive.</p>
      {!p.inbox.length && <p className="rounded-2xl border border-dashed border-line p-5 text-center text-muted">No messages yet</p>}
      <ul className="grid max-w-xl gap-3" aria-live="polite">{p.inbox.map(m => <li key={m.id} className="rounded-2xl rounded-ss-sm bg-olive-soft px-4 py-3"><p className="text-sm text-muted">{m.channel === 'whatsapp' ? 'WhatsApp' : 'Email'} to <span className="num">{m.masked}</span> · {new Date(m.at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}</p><p className="text-lg break-words whitespace-pre-line" dir="auto">{m.body}</p>{m.deliveryId && m.channel === 'whatsapp' && <button className="btn-line mt-2" onClick={() => void go(() => api('admin/practice-stop', { deliveryId: m.deliveryId }), 'The guest replied STOP. They get no more offers on WhatsApp.')}>Reply STOP as the guest</button>}</li>)}</ul></section>
  </>;
}

const num = (s: string) => (/^\d+(\.\d+)?$/.test(s.trim()) ? Number(s) : NaN);

function Rewards({ d, menu, act }: { d: Data; menu: Menu; act: Act }) {
  const s = d.settings, n = d.numbers;
  const [f, set] = useState({ welcomeOn: s.welcomeOn, cap: String(s.cap / 100), days: String(Math.round(s.hours / 24)), emailClaims: s.emailClaims, pointsOn: s.pointsOn, perVisit: String(s.perVisit), bonus: String(s.bonus), reviewUrl: s.reviewUrl, referralOn: s.referralOn, referralPercent: String(s.referralPercent), referralDays: String(s.referralDays) });
  const [a, setA] = useState({ dishId: '', points: '' });
  const box = (k: 'welcomeOn' | 'emailClaims' | 'pointsOn' | 'referralOn', label: string) => <label className="flex min-h-11 cursor-pointer items-center gap-3 font-semibold"><input type="checkbox" className="size-5 accent-olive" checked={f[k]} onChange={e => set({ ...f, [k]: e.target.checked })} />{label}</label>;
  const field = (k: 'cap' | 'days' | 'perVisit' | 'bonus' | 'referralPercent' | 'referralDays', label: string) => <label><span className="label">{label}</span><input className="field num" inputMode="numeric" required value={f[k]} onChange={e => set({ ...f, [k]: e.target.value })} /></label>;
  return <>
    <dl className="flex flex-wrap gap-x-10 gap-y-4">{[['Free starters claimed', n.issued], ['Used', n.redeemed], ['Expired', n.expired], ['Guests who came back', `${n.returned} of ${n.visitors}`], ['Cost of rewards', formatMoney(n.discounts)]].map(([k, v]) => <div key={k}><dt className="text-muted">{k}</dt><dd className="num font-display text-3xl">{v}</dd></div>)}</dl>
    <section className="border-t border-line pt-5"><h2 className="text-2xl">What points can buy</h2><p className="mb-2 text-muted">Change these at any time. Points already spent do not change.</p>
      <ul className="divide-y divide-line">{d.catalog.map(i => <PointsRow key={`${i.id}${i.points}${i.active}${i.dailyLimit}`} i={i} act={act} />)}</ul>
      <form className="mt-3 flex flex-wrap items-end gap-3" onSubmit={e => { e.preventDefault(); void act(() => api('admin/catalog', { dishId: a.dishId, points: num(a.points) }), 'Added.').then(x => x && setA({ dishId: '', points: '' })); }}>
        <label className="min-w-48 flex-1"><span className="label">Add a dish</span><select className="field" required value={a.dishId} onChange={e => setA({ ...a, dishId: e.target.value })}><option value="">Choose a dish</option>{menu.dishes.filter(x => !d.catalog.some(c => c.dishId === x.id)).map(x => <option key={x.id} value={x.id}>{x.nameEn} ({formatMoney(x.price)})</option>)}</select></label>
        <label className="w-28"><span className="label">Points</span><input className="field num" inputMode="numeric" required value={a.points} onChange={e => setA({ ...a, points: e.target.value })} /></label><button className="btn-main" disabled={!a.dishId || !num(a.points)}>Add</button></form></section>
    <form className="grid gap-5 border-t border-line pt-5" onSubmit={e => { e.preventDefault(); void act(() => api('admin/loyalty', { welcomeOn: f.welcomeOn, cap: Math.round(num(f.cap) * 100), hours: num(f.days) * 24, emailClaims: f.emailClaims, pointsOn: f.pointsOn, perVisit: num(f.perVisit), bonus: num(f.bonus), reviewUrl: f.reviewUrl.trim(), referralOn: f.referralOn, referralPercent: num(f.referralPercent), referralDays: num(f.referralDays) }, 'PATCH'), 'Reward settings saved.'); }}>
      <div><h2 className="text-2xl">Free starter for the next visit</h2>{box('welcomeOn', 'Offer it to new guests')}<div className="grid max-w-md grid-cols-2 gap-3">{field('cap', 'Most it can be worth (Rs)')}{field('days', 'Days before it expires')}</div>{box('emailClaims', 'Allow email instead of a mobile number')}{f.emailClaims && <Notice>One person can make many email addresses and claim many free starters. A mobile number is safer.</Notice>}</div>
      <div><h2 className="text-2xl">Points</h2>{box('pointsOn', 'Give points')}<div className="grid max-w-md grid-cols-2 gap-3">{field('perVisit', 'Points for each visit')}{field('bonus', 'Extra for using the free starter')}</div></div>
      <div><h2 className="text-2xl">Bring a friend</h2><p className="text-muted">A guest who uses the free starter gets one invitation. When they come with a new guest and each buys a main course, both get money off. Staff confirm it at the table.</p>{box('referralOn', 'Give invitations')}<div className="grid max-w-md grid-cols-2 gap-3">{field('referralPercent', 'Percent off each main course')}{field('referralDays', 'Days before it expires')}</div></div>
      <label className="max-w-xl"><span className="label">Google review link (optional)</span><input className="field" type="url" placeholder="https://" value={f.reviewUrl} onChange={e => set({ ...f, reviewUrl: e.target.value })} /><span className="mt-1 block text-sm text-muted">Every guest sees the same link, whatever rating they give.</span></label>
      <button className="btn-accent w-fit">Save reward settings</button></form>
    <section className="border-t border-line pt-5"><h2 className="text-2xl">Which dishes count</h2><p className="mb-2 text-muted">The free starter comes from a Starter category and needs a paid dish from a Main category.</p><ul className="max-w-xl divide-y divide-line">{menu.categories.map(c => <li key={c.id} className="flex items-center justify-between gap-3 py-2"><span>{c.name}</span><select className="field w-auto" aria-label={`Type of ${c.name}`} value={c.kind} onChange={e => void act(() => api(`admin/categories/${c.id}`, { kind: e.target.value }, 'PATCH'), `${c.name} updated.`)}><option value="starter">Starter</option><option value="main">Main</option><option value="other">Other</option></select></li>)}</ul></section>
  </>;
}

function PointsRow({ i, act }: { i: Item; act: Act }) {
  const [points, setPoints] = useState(String(i.points)), [limit, setLimit] = useState(i.dailyLimit ? String(i.dailyLimit) : '');
  const save = (active: boolean) => act(() => api('admin/catalog', { dishId: i.dishId, points: num(points), dailyLimit: limit ? num(limit) : null, active }), `${i.name} saved.`);
  const changed = points !== String(i.points) || limit !== (i.dailyLimit ? String(i.dailyLimit) : '');
  return <li className="flex flex-wrap items-end gap-3 py-3"><span className={`min-w-40 flex-1 self-center font-semibold ${i.active ? '' : 'text-muted line-through'}`}>{i.name}</span><label className="w-24"><span className="label">Points</span><input className="field num" aria-label={`Points for ${i.name}`} inputMode="numeric" value={points} onChange={e => setPoints(e.target.value)} /></label><label className="w-32"><span className="label">Limit per day</span><input className="field num" placeholder="None" inputMode="numeric" value={limit} onChange={e => setLimit(e.target.value)} /></label><button className="btn-main" disabled={!changed || !num(points) || (!!limit && !num(limit))} onClick={() => void save(i.active)}>Save</button><button className="btn-line" onClick={() => void save(!i.active)}>{i.active ? 'Turn off' : 'Turn on'}</button></li>;
}

function Guests({ d, act }: { d: Data; act: Act }) {
  const [g, setG] = useState<Guest | null>(null), [points, setPoints] = useState(''), [reason, setReason] = useState('');
  return <>
    {!d.guests.length && <p className="text-muted">No guests have joined yet. They join from the Rewards tab on their phone.</p>}
    {d.guests.length > 0 && <div className="overflow-x-auto"><table className="w-full min-w-2xl text-left"><thead className="text-sm text-muted"><tr>{['Guest', 'Visits', 'Last visit', 'Points', 'Free starter', ''].map(h => <th key={h} className="py-2 pr-4 font-semibold">{h}</th>)}</tr></thead><tbody className="divide-y divide-line">{d.guests.map(x => <tr key={x.id}><td className="py-2 pr-4"><b dir="auto">{x.name}</b><span className="num block text-sm text-muted">{x.contact}</span></td><td className="num pr-4">{x.visits}</td><td className="num pr-4">{x.last ?? '—'}</td><td className="num pr-4 font-semibold">{x.points}</td><td className="pr-4 capitalize">{x.reward ?? '—'}</td><td className="text-right"><button className="btn-line" onClick={() => { setG(x); setPoints(''); setReason(''); }}>Manage</button></td></tr>)}</tbody></table></div>}
    {g && <Sheet title={g.name} onClose={() => setG(null)}><form className="grid gap-4" onSubmit={e => { e.preventDefault(); void act(() => api(`admin/guests/${g.id}/points`, { points: Number(points), reason }), 'Points adjusted.').then(() => setG(null)); }}><label><span className="label">Points to add, or a minus number to remove</span><input className="field num" required pattern="-?[0-9]+" value={points} onChange={e => setPoints(e.target.value)} /></label><label><span className="label">Reason</span><input className="field" required minLength={3} maxLength={200} value={reason} onChange={e => setReason(e.target.value)} /></label><p className="text-sm text-muted">The guest sees this reason, and it is saved in History with your name.</p><button className="btn-accent">Save</button></form>
      <div className="mt-6 grid gap-3 border-t border-line pt-5"><h3 className="font-semibold">If this guest asks about their data</h3><div className="flex flex-wrap gap-2"><button className="btn-line" onClick={() => void act(async () => saveFile(`guest-${g.id.slice(0, 8)}.json`, JSON.stringify(await api(`admin/guests/${g.id}/data`, {}), null, 2), 'application/json'), 'File downloaded. Give it only to this guest.')}>Download their data</button>
        <button className="btn-danger" onClick={() => { if (confirm(`Delete ${g.name}? Their name, number, rewards and points are removed for good. Paid bills stay, without the name.`)) void act(() => api(`admin/guests/${g.id}/delete`, {}), 'Guest deleted.').then(() => setG(null)); }}>Delete this guest</button></div></div></Sheet>}
  </>;
}
