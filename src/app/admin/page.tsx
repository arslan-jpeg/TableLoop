'use client';
import { useCallback, useEffect, useState } from 'react';
import { api, ApiError } from '@/lib/client';
import { formatMoney, PAYMENT_TYPES, type PaymentType } from '@/lib/money';
import { ALLERGY_TEXT, builtIn, LANGUAGES, translate } from '@/lib/i18n';
import type { Dish, Menu } from '@/server/menu';
import type { daySummary } from '@/server/bills';
import { Loading, Notice, Sheet, SignInNeeded, StaffBar } from '../ui';
import { DayTable, PAY } from '../day';
import { Loyalty, type LoyaltyTab } from './loyalty';
import { Messages } from './messages';
import { Reports } from './reports';
import { Languages } from './languages';
import { ChangePassword, MenuFile, SetupGuide } from './setup';

type Data = {
  role: string; name: string; menu: Menu; urdu: Record<string, string>; baseUrl: string; practice: boolean; day: Awaited<ReturnType<typeof daySummary>>;
  tables: { id: string; label: string; token: string; active: boolean }[]; staff: { id: string; name: string; email: string | null; role: string; active: boolean }[];
  devices: { id: string; label: string }[]; audit: { id: number; action: string; detail: Record<string, unknown>; at: string; name: string | null }[];
  plan: { status: string; trialEnds: string | null; paidUntil: string | null; orderUntil: string | null; trialOver: boolean | null; late: boolean | null }; setup: { done: string[]; ordered: boolean; rewards: boolean | null }; support: string | null;
};
type Act = (fn: () => Promise<unknown>, done: string) => Promise<boolean>;
const TABS = ['Today', 'Reports', 'Menu', 'Rewards', 'Guests', 'Messages', 'Feedback', 'Tables & QR', 'Languages', 'Staff', 'Settings', 'History', 'Demo tools'] as const;
const LOYALTY: readonly string[] = ['Rewards', 'Guests', 'Feedback', 'Demo tools'];

export default function Admin() {
  const [d, setD] = useState<Data | null>(null), [err, setErr] = useState<ApiError | null>(null), [tab, setTab] = useState<(typeof TABS)[number]>('Today');
  const [msg, setMsg] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const load = useCallback(() => api<Data>('admin').then(setD, setErr), []);
  useEffect(() => { void load(); }, [load]);
  const act: Act = async (fn, done) => {
    try { await fn(); setMsg({ kind: 'ok', text: done }); await load(); return true; } catch (e) { setMsg({ kind: 'error', text: (e as Error).message }); return false; }
  };
  if (err && !d) return <SignInNeeded code={err.code} message={err.message} />;
  if (!d) return <Loading />;
  return (
    <div className="min-h-dvh">
      {d.support && <div className="flex flex-wrap items-center gap-3 bg-citrus px-4 py-2 font-semibold"><p className="flex-1">Support view until {new Date(d.support).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}. You can look, but nothing you change is saved.</p><button className="btn-line" onClick={() => void api('platform/support/end', {}).then(() => { location.href = '/platform'; })}>Stop looking</button></div>}
      <StaffBar title={d.menu.business.name} sub={`Admin · ${d.name}`} role={d.role} />
      <nav className="flex overflow-x-auto border-b border-line bg-paper px-2" aria-label="Admin sections">{TABS.filter(t => t !== 'Demo tools' || d.practice).map(t => <button key={t} aria-current={tab === t ? 'page' : undefined} className={`min-h-12 shrink-0 border-b-3 px-4 font-semibold ${tab === t ? 'border-olive' : 'border-transparent text-muted'}`} onClick={() => { setTab(t); setMsg(null); }}>{t}</button>)}</nav>
      <main className="mx-auto grid max-w-5xl gap-5 p-4 sm:p-6">
        {msg && <Notice kind={msg.kind}>{msg.text}</Notice>}
        {tab === 'Today' && <Today d={d} act={act} go={t => { setTab(t as (typeof TABS)[number]); setMsg(null); }} />}
        {tab === 'Reports' && <Reports canDownload={!d.support} />}
        {tab === 'Languages' && <Languages enabled={d.menu.location.languages} act={act} />}
        {tab === 'Menu' && <MenuEditor d={d} act={act} />}
        {LOYALTY.includes(tab) && <Loyalty key={tab} tab={tab as LoyaltyTab} menu={d.menu} act={act} />}
        {tab === 'Messages' && <Messages act={act} />}
        {tab === 'Tables & QR' && <Tables d={d} act={act} />}
        {tab === 'Staff' && <StaffTab d={d} act={act} />}
        {tab === 'Settings' && <><Settings d={d} act={act} />{d.setup.done.includes('hidden') && <button className="min-h-11 w-fit text-olive underline" onClick={() => void act(() => api('admin/setup', { step: 'hidden', done: false }), 'The setup guide is back on the Today page.')}>Show the setup guide again</button>}{!d.support && <ChangePassword />}</>}
        {tab === 'History' && <ul className="divide-y divide-line">{!d.audit.length && <li className="text-muted">Nothing recorded yet.</li>}{d.audit.map(a => <li key={a.id} className="flex flex-wrap gap-x-4 py-2.5"><time className="num w-40 text-sm text-muted">{new Date(a.at).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' })}</time><b>{a.action.replace(/[._]/g, ' ')}</b><span>{a.name}</span><span className="text-sm text-muted">{String(a.detail.name ?? a.detail.table ?? a.detail.check ?? a.detail.label ?? '')}</span></li>)}</ul>}
      </main>
    </div>
  );
}

const nice = (s: string) => new Date(`${s}T12:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
function PlanNotice({ p }: { p: Data['plan'] }) {
  if (p.status === 'suspended') return <Notice kind="error">{p.orderUntil ? `Phone ordering and offers stop after ${nice(p.orderUntil)}.` : 'Phone ordering and offers are stopped.'} Your records are safe and you can still download them. Contact TableLoop to continue.</Notice>;
  if (p.status === 'trial' && p.trialEnds) return <Notice>{p.trialOver ? `Your free trial ended on ${nice(p.trialEnds)}. Contact TableLoop to continue.` : `Free trial until ${nice(p.trialEnds)}.`}</Notice>;
  return p.late ? <Notice>Your plan was paid until {nice(p.paidUntil!)}. Please pay TableLoop to continue.</Notice> : null;
}

function Today({ d, act, go }: { d: Data; act: Act; go: (tab: string) => void }) {
  const has = (s: string) => d.setup.done.includes(s);
  const steps = [
    { title: 'Add your menu', text: 'Type the dishes, or upload a spreadsheet with the whole menu.', done: d.menu.dishes.length > 0, tab: 'Menu' },
    { title: 'Check allergens with your kitchen', text: 'Guests see “not verified” until you approve each dish.', done: d.menu.dishes.length > 0 && d.menu.dishes.every(x => x.approved), tab: 'Menu' },
    { title: 'Set tax, service fee and POS', text: 'Ask your accountant for the right tax rates, then save Settings.', done: has('tax'), tab: 'Settings' },
    { title: 'Add your staff', text: 'A PIN is enough for waiters and the kitchen.', done: d.staff.filter(s => s.active).length > 1, tab: 'Staff' },
    { title: 'Print the QR codes', text: 'Put one on each table, then scan one with your own phone.', done: has('qr'), href: '/admin/qr', mark: 'qr' as const },
    { title: 'Choose your offers', text: 'Set the free starter, points and friend offer.', done: d.setup.rewards !== null, tab: 'Rewards' },
    { title: 'Send a test order', text: 'Open a table as a guest, order one dish and take the payment.', done: d.setup.ordered, tab: 'Tables & QR' },
  ];
  const sales = d.day.byType.reduce((s, r) => s + r.sales, 0), bills = d.day.byType.reduce((s, r) => s + r.bills, 0);
  const pending = d.menu.dishes.filter(x => !x.approved).length;
  return <>
    <PlanNotice p={d.plan} />
    {!has('hidden') && <SetupGuide steps={steps} go={go} act={act} />}
    <dl className="grid gap-x-10 gap-y-4 sm:flex">{[['Sales before tax', formatMoney(sales)], ['Bills paid', String(bills)], ['Average bill', bills ? formatMoney(Math.round(sales / bills)) : '—']].map(([k, v]) => <div key={k}><dt className="text-muted">{k}</dt><dd className="num font-display text-4xl">{v}</dd></div>)}</dl>
    {pending > 0 && <Notice>{pending} dish{pending > 1 ? 'es need' : ' needs'} an allergen check. Guests see “not verified” until you approve {pending > 1 ? 'them' : 'it'} in Menu.</Notice>}
    <section><h2 className="mb-2 text-2xl">Payments</h2><DayTable d={d.day} /></section>
    {d.day.top.length > 0 && <section><h2 className="mb-2 text-2xl">Most ordered today</h2><ol className="divide-y divide-line">{d.day.top.map(t => <li key={t.name} className="flex justify-between py-2"><span>{t.name}</span><b className="num">{t.qty}</b></li>)}</ol></section>}
  </>;
}

function MenuEditor({ d, act }: { d: Data; act: Act }) {
  const [edit, setEdit] = useState<Dish | 'new' | null>(null), [cat, setCat] = useState('');
  return <>
    <div className="flex flex-wrap gap-2"><button className="btn-accent" disabled={!d.menu.categories.length} onClick={() => setEdit('new')}>Add a dish</button><MenuFile act={act} />
      <form className="ml-auto flex gap-2" onSubmit={e => { e.preventDefault(); void act(() => api('admin/categories', { name: cat }), 'Category added.').then(x => x && setCat('')); }}><input className="field" aria-label="New category name" placeholder="New category" value={cat} onChange={e => setCat(e.target.value)} /><button className="btn-line shrink-0" disabled={!cat.trim()}>Add</button></form></div>
    {!d.menu.categories.length && <p className="text-muted">Start by adding a category, such as Starters.</p>}
    {d.menu.categories.map(c => <section key={c.id}><h2 className="text-2xl">{c.name}</h2><ul className="divide-y divide-line">
      {d.menu.dishes.filter(x => x.categoryId === c.id).map(x => <li key={x.id} className="flex flex-wrap items-center gap-3 py-2.5">
        <span aria-hidden className="text-2xl">{x.emoji}</span>
        <span className="min-w-40 flex-1"><b>{x.nameEn}</b> {d.urdu[x.id] && <span lang="ur" dir="rtl" className="text-sm">{d.urdu[x.id]}</span>}<span className="num block text-sm text-muted">{formatMoney(x.price)}</span></span>
        {x.approved ? <span className="chip bg-olive-soft text-olive">Allergens checked</span> : <button className="btn-line !border-citrus text-sm" onClick={() => { if (confirm(`${x.nameEn}\n\nContains: ${x.allergens.join(', ') || 'none listed'}\nMay contain: ${x.crossContact.join(', ') || 'none listed'}\nFree from: ${x.freeFrom.join(', ') || 'none listed'}\n\nHave you checked this with the kitchen?`)) void act(() => api(`admin/dishes/${x.id}/approve`, {}), `${x.nameEn} approved.`); }}>Check allergens</button>}
        <label className="flex min-h-11 cursor-pointer items-center gap-2 text-sm"><input type="checkbox" className="size-5 accent-olive" checked={x.available} onChange={e => void act(() => api('staff/availability', { dishId: x.id, available: e.target.checked }, 'PATCH'), `${x.nameEn} is now ${e.target.checked ? 'available' : 'sold out'}.`)} />Available</label>
        <button className="btn-line" onClick={() => setEdit(x)}>Edit</button></li>)}</ul></section>)}
    {edit && <DishForm dish={edit === 'new' ? null : edit} d={d} act={act} onClose={() => setEdit(null)} />}
  </>;
}

function DishForm({ dish, d, act, onClose }: { dish: Dish | null; d: Data; act: Act; onClose: () => void }) {
  const [f, set] = useState({ categoryId: dish?.categoryId ?? d.menu.categories[0].id, name: dish?.nameEn ?? '', nameUr: dish ? d.urdu[dish.id] ?? '' : '', description: dish?.description ?? '', price: dish ? String(dish.price / 100) : '', emoji: dish?.emoji ?? '🍽️', tags: dish?.tags.join(', ') ?? '', allergens: dish?.allergens.join(', ') ?? '', crossContact: dish?.crossContact.join(', ') ?? '', freeFrom: dish?.freeFrom.join(', ') ?? '' });
  const [busy, setBusy] = useState(false), [err, setErr] = useState('');
  const list = (s: string) => [...new Set(s.toLowerCase().split(',').map(x => x.trim()).filter(Boolean))];
  const price = Math.round(Number(f.price) * 100);
  const input = (k: keyof typeof f, label: string, extra: object = {}, hint = '') => <label><span className="label">{label}</span><input className="field" value={f[k]} onChange={e => set({ ...f, [k]: e.target.value })} {...extra} />{hint && <span className="mt-1 block text-sm text-muted">{hint}</span>}</label>;
  return (
    <Sheet title={dish ? `Edit ${dish.nameEn}` : 'Add a dish'} onClose={onClose}>
      <form className="grid gap-4" onSubmit={async e => {
        e.preventDefault(); setBusy(true); setErr('');
        const body = { ...f, price, available: dish?.available ?? true, tags: list(f.tags), allergens: list(f.allergens), crossContact: list(f.crossContact), freeFrom: list(f.freeFrom) };
        try { await api(dish ? `admin/dishes/${dish.id}` : 'admin/dishes', body, dish ? 'PATCH' : 'POST'); void act(async () => {}, 'Dish saved.'); onClose(); } catch (x) { setErr((x as Error).message); setBusy(false); }
      }}>
        {input('name', 'Name', { required: true, maxLength: 80 })}
        {input('nameUr', 'Name in Urdu', { lang: 'ur', dir: 'rtl', maxLength: 80 })}
        {input('description', 'Description', { maxLength: 300 })}
        <div className="grid grid-cols-3 gap-3">{input('price', 'Price (Rs)', { required: true, inputMode: 'decimal' })}{input('emoji', 'Picture')}<label><span className="label">Category</span><select className="field" value={f.categoryId} onChange={e => set({ ...f, categoryId: e.target.value })}>{d.menu.categories.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label></div>
        {input('tags', 'Search words', {}, 'For example: chicken, spicy, vegetarian, popular')}
        <fieldset className="grid gap-3 rounded-xl bg-cream p-4"><legend className="sr-only">Allergens</legend><p className="text-sm">Use: gluten, dairy, nuts, egg, fish, shellfish, sesame, soy. Changes here need a new allergen check.</p>{input('allergens', 'Contains')}{input('crossContact', 'May contain traces of')}{input('freeFrom', 'Kitchen confirms free from')}</fieldset>
        {err && <Notice kind="error">{err}</Notice>}
        <button className="btn-accent" disabled={busy || !Number.isFinite(price) || price < 0 || !f.price}>Save dish</button>
        {dish && <button type="button" className="btn-danger" onClick={() => { if (confirm(`Remove ${dish.nameEn} from the menu? Old orders keep it.`)) void act(() => api(`admin/dishes/${dish.id}/archive`, {}), 'Dish removed.').then(onClose); }}>Remove from menu</button>}
      </form>
    </Sheet>
  );
}

function Tables({ d, act }: { d: Data; act: Act }) {
  const [label, setLabel] = useState('');
  return <>
    <div className="flex flex-wrap gap-2"><a className="btn-accent" href="/admin/qr">Print QR codes</a><form className="ml-auto flex gap-2" onSubmit={e => { e.preventDefault(); void act(() => api('admin/tables', { label }), `Table ${label} added.`).then(x => x && setLabel('')); }}><input className="field" aria-label="New table name" placeholder="New table, e.g. 13" maxLength={20} value={label} onChange={e => setLabel(e.target.value)} /><button className="btn-line shrink-0" disabled={!label.trim()}>Add</button></form></div>
    <ul className="divide-y divide-line">{d.tables.map(t => <li key={t.id} className="flex items-center gap-3 py-2"><b className="flex-1">Table {t.label}</b><a className="btn-line" href={`/t/${t.token}`} target="_blank">Open as guest</a><button className="btn-danger" onClick={() => { if (confirm(`Replace the QR code for table ${t.label}? The printed code will stop working.`)) void act(() => api(`admin/tables/${t.id}/rotate`, {}), `New QR code made for table ${t.label}. Print it again.`); }}>Replace QR</button></li>)}</ul>
  </>;
}

function StaffTab({ d, act }: { d: Data; act: Act }) {
  const blank = { name: '', role: 'waiter', email: '', password: '', pin: '' };
  const [f, set] = useState(blank), [label, setLabel] = useState('');
  return <>
    <ul className="divide-y divide-line">{d.staff.map(s => <li key={s.id} className="flex flex-wrap items-center gap-3 py-2"><span className={`flex-1 ${s.active ? '' : 'text-muted line-through'}`}><b>{s.name}</b> <span className="capitalize">{s.role}</span>{s.email && <span className="block text-sm text-muted">{s.email}</span>}</span>{s.role !== 'owner' && <button className={s.active ? 'btn-danger' : 'btn-line'} onClick={() => void act(() => api(`admin/staff/${s.id}`, { active: !s.active }, 'PATCH'), `${s.name} ${s.active ? 'can no longer sign in' : 'can sign in again'}.`)}>{s.active ? 'Turn off' : 'Turn on'}</button>}</li>)}</ul>
    <form className="card grid gap-3 p-5 sm:grid-cols-2" onSubmit={e => { e.preventDefault(); void act(() => api('admin/staff', f), `${f.name} added.`).then(x => x && set(blank)); }}>
      <h2 className="text-2xl sm:col-span-2">Add a person</h2>
      <label><span className="label">Name</span><input className="field" required value={f.name} onChange={e => set({ ...f, name: e.target.value })} /></label>
      <label><span className="label">Role</span><select className="field" value={f.role} onChange={e => set({ ...f, role: e.target.value })}>{['manager', 'cashier', 'waiter', 'kitchen'].filter(r => r !== 'manager' || d.role === 'owner').map(r => <option key={r} value={r}>{r[0].toUpperCase() + r.slice(1)}</option>)}</select></label>
      <label><span className="label">PIN for shared tablets</span><input className="field num" inputMode="numeric" maxLength={6} value={f.pin} onChange={e => set({ ...f, pin: e.target.value.replace(/\D/g, '') })} /></label>
      <label><span className="label">Email (optional)</span><input className="field" type="email" value={f.email} onChange={e => set({ ...f, email: e.target.value })} /></label>
      {f.email && <label><span className="label">Password</span><input className="field" type="password" autoComplete="new-password" minLength={8} required value={f.password} onChange={e => set({ ...f, password: e.target.value })} /></label>}
      <button className="btn-main sm:col-span-2">Add person</button></form>
    <section className="card grid gap-3 p-5"><h2 className="text-2xl">Shared tablets</h2><p className="text-muted">Open this page on the kitchen or counter tablet and register it. Staff can then sign in there with a PIN.</p>
      {d.devices.map(x => <p key={x.id} className="flex items-center justify-between"><span>{x.label}</span><button className="btn-danger" onClick={() => void act(() => api(`admin/devices/${x.id}/remove`, {}), `${x.label} removed.`)}>Remove</button></p>)}
      <form className="flex gap-2" onSubmit={e => { e.preventDefault(); void act(() => api('admin/devices', { label }), 'This device is registered. Choose “Switch user” to try a PIN.').then(x => x && setLabel('')); }}><input className="field" aria-label="Tablet name" placeholder="Tablet name, e.g. Kitchen" value={label} onChange={e => setLabel(e.target.value)} /><button className="btn-line shrink-0" disabled={!label.trim()}>Register this device</button></form></section>
  </>;
}

function Settings({ d, act }: { d: Data; act: Act }) {
  const l = d.menu.location;
  const [f, set] = useState({ name: l.name, address: l.address, phone: l.phone, accepting: l.accepting, posMode: l.posMode, languages: l.languages, allergenLangs: l.allergenLangs, fee: String(l.feeBp / 100), rates: Object.fromEntries(PAYMENT_TYPES.map(p => [p, String(d.menu.rates[p] / 100)])) as Record<PaymentType, string> });
  const bp = (s: string) => Math.round(Number(s) * 100);
  return (
    <form className="grid max-w-2xl gap-6" onSubmit={e => { e.preventDefault(); void act(() => api('admin/settings', { ...f, feeBp: bp(f.fee), rates: Object.fromEntries(PAYMENT_TYPES.map(p => [p, bp(f.rates[p])])) }, 'PATCH'), 'Settings saved.'); }}>
      <label className="flex min-h-11 cursor-pointer items-center gap-3 font-semibold"><input type="checkbox" className="size-5 accent-olive" checked={f.accepting} onChange={e => set({ ...f, accepting: e.target.checked })} />Take orders from guests&apos; phones</label>
      <div className="grid gap-3 sm:grid-cols-2"><label><span className="label">Location name</span><input className="field" required value={f.name} onChange={e => set({ ...f, name: e.target.value })} /></label><label><span className="label">Phone</span><input className="field" value={f.phone} onChange={e => set({ ...f, phone: e.target.value })} /></label><label className="sm:col-span-2"><span className="label">Address</span><input className="field" value={f.address} onChange={e => set({ ...f, address: e.target.value })} /></label></div>
      <fieldset><legend className="mb-2 font-display text-2xl">Languages</legend>{Object.entries(LANGUAGES).map(([k, v]) => <label key={k} className="flex min-h-11 items-center gap-3"><input type="checkbox" className="size-5 accent-olive" disabled={k === 'en'} checked={f.languages.includes(k)} onChange={e => set({ ...f, languages: e.target.checked ? [...f.languages, k] : f.languages.filter(x => x !== k) })} /><span lang={k}>{v.name}</span></label>)}<p className="text-sm text-muted">English and Urdu come with TableLoop. For the others, add your own texts in Languages. Anything missing shows in English, and allergy answers stay in English.</p>
        {f.languages.filter(k => builtIn(k, 'a_contains') && k !== 'en').map(k => <label key={k} className="mt-2 flex cursor-pointer items-start gap-3"><input type="checkbox" className="mt-1 size-5 shrink-0 accent-olive" checked={f.allergenLangs.includes(k)} onChange={e => set({ ...f, allergenLangs: e.target.checked ? [...f.allergenLangs, k] : f.allergenLangs.filter(x => x !== k) })} /><span>A fluent person has checked the {LANGUAGES[k].name} allergy answers<span className="block text-sm text-muted">Until you tick this, “Ask the menu” gives allergy answers in English.</span></span></label>)}
        {f.languages.filter(k => builtIn(k, 'a_contains') && k !== 'en').map(k => <details key={k} className="mt-2"><summary className="min-h-11 cursor-pointer py-2 font-semibold text-olive">Read the {LANGUAGES[k].name} allergy wording</summary><ul className="divide-y divide-line">{ALLERGY_TEXT.map(x => <li key={x} className="grid gap-x-6 gap-y-1 py-2 sm:grid-cols-2"><span>{translate('en', x, { dish: 'Chicken Tikka', option: 'Soy glaze', a: translate('en', 'g_dairy') })}</span><span lang={k} dir={LANGUAGES[k].dir}>{translate(k, x, { dish: 'Chicken Tikka', option: 'Soy glaze', a: translate(k, 'g_dairy') })}</span></li>)}</ul></details>)}</fieldset>
      <fieldset className="grid gap-3"><legend className="mb-1 font-display text-2xl">Tax by payment type</legend><p className="text-sm text-muted">Confirm your rates with your accountant. Changes apply to bills paid from now on.</p><div className="grid grid-cols-2 gap-3 sm:grid-cols-5">{PAYMENT_TYPES.map(p => <label key={p}><span className="label">{PAY[p]} %</span><input className="field num" inputMode="decimal" required value={f.rates[p]} onChange={e => set({ ...f, rates: { ...f.rates, [p]: e.target.value } })} /></label>)}<label><span className="label">Service fee %</span><input className="field num" inputMode="decimal" required value={f.fee} onChange={e => set({ ...f, fee: e.target.value })} /></label></div></fieldset>
      <fieldset><legend className="mb-2 font-display text-2xl">Your POS</legend>{[['companion', 'We keep our POS', 'Your POS prints the tax invoice. Staff mark each order when it is entered there.'], ['standalone', 'We do not have a POS', 'TableLoop bills are order summaries, not official tax invoices.']].map(([k, a, b]) => <label key={k} className="flex cursor-pointer gap-3 py-2"><input type="radio" name="pos" className="mt-1 size-5 accent-olive" checked={f.posMode === k} onChange={() => set({ ...f, posMode: k })} /><span><b>{a}</b><span className="block text-sm text-muted">{b}</span></span></label>)}</fieldset>
      <button className="btn-accent w-fit">Save settings</button>
    </form>
  );
}
