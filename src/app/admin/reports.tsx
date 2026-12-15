'use client';
import { useCallback, useEffect, useState } from 'react';
import { api, saveFile } from '@/lib/client';
import { formatMoney } from '@/lib/money';
import type { report } from '@/server/reports';
import { Loading, Notice } from '../ui';

type R = Awaited<ReturnType<typeof report>>;
const day = (d: string, o: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'short' }) => new Date(`${d}T12:00`).toLocaleDateString('en-GB', o);
const shift = (d: string, n: number) => new Date(Date.parse(d) + n * 86400_000).toISOString().slice(0, 10);

export function Reports({ canDownload }: { canDownload: boolean }) {
  const [r, setR] = useState<R | null>(null), [err, setErr] = useState(''), [today, setToday] = useState(''), [range, setRange] = useState({ from: '', to: '' }), [busy, setBusy] = useState(false);
  const load = useCallback(async (from: string, to: string) => {
    setBusy(true); setErr('');
    try { const x = await api<R>(`admin/reports?from=${from}&to=${to}`); setR(x); setRange({ from: x.from, to: x.to }); return x; } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  }, []);
  useEffect(() => { void load('', '').then(x => x && setToday(x.to)); }, [load]);
  if (!r) return err ? <Notice kind="error">{err}</Notice> : <Loading />;
  const s = r.sales, g = r.guests, m = r.messages, length = (Date.parse(r.to) - Date.parse(r.from)) / 86400_000 + 1;
  const n = (v: number) => v.toLocaleString('en-US');
  const facts = (list: [string, string, string?][]) => <dl className="grid grid-cols-2 gap-x-6 gap-y-4 sm:gap-x-10 lg:grid-cols-3">{list.map(([k, v, note]) => <div key={k}><dt className="text-muted">{k}</dt><dd className="num w-fit font-display text-2xl">{v}</dd>{note && <dd className="text-sm text-muted">{note}</dd>}</div>)}</dl>;
  return <>
    <form className="flex flex-wrap items-end gap-2" onSubmit={e => { e.preventDefault(); void load(range.from, range.to); }}>
      {[7, 30, 90].map(d => <button key={d} type="button" aria-pressed={r.to === today && length === d} className={`min-h-11 rounded-full border px-4 font-semibold ${r.to === today && length === d ? 'border-olive bg-olive text-cream' : 'border-line bg-paper'}`} onClick={() => void load(shift(today, 1 - d), today)}>{d} days</button>)}
      <label className="sm:ml-auto"><span className="label">From</span><input type="date" className="field" required max={range.to} value={range.from} onChange={e => setRange({ ...range, from: e.target.value })} /></label>
      <label><span className="label">To</span><input type="date" className="field" required min={range.from} value={range.to} onChange={e => setRange({ ...range, to: e.target.value })} /></label>
      <button className="btn-line" disabled={busy}>Show</button>
    </form>
    {err && <Notice kind="error">{err}</Notice>}
    <section className="grid gap-4"><div className="flex flex-wrap items-end gap-x-12 gap-y-3"><div><p className="text-muted">Sales after discounts and refunds, before tax</p><p className="num font-display text-5xl">{formatMoney(s.net)}</p></div>
      <div><p className="text-muted">Bills paid</p><p className="num font-display text-3xl">{n(s.bills)}</p></div><div><p className="text-muted">Average bill</p><p className="num font-display text-3xl">{s.bills ? formatMoney(Math.round(s.gross / s.bills / 100) * 100) : '—'}</p></div></div>
      {s.bills > 0 ? <Chart daily={r.daily} /> : <p className="rounded-2xl border border-dashed border-line p-6 text-center text-muted">No bills were paid between {day(r.from)} and {day(r.to)}.</p>}
      {facts([['Discounts given', formatMoney(s.discounts), 'Already taken off the sales above'], ['Refunds', formatMoney(s.refunded), 'Counted on the day of the refund'], ['Tax', formatMoney(s.tax)], ['Service fees', formatMoney(s.fees)], ['Tips', formatMoney(s.tips)]])}
    </section>
    <section className="grid gap-4 border-t border-line pt-5"><h2 className="text-2xl">Do guests come back?</h2>
      <Rate label="First-time guests who returned within 14 days" part={r.rates.returned} of={r.rates.returnOf} wait="No first-time guest has had 14 days yet." />
      <Rate label="Free starters that were used" part={r.rates.starterUsed} of={r.rates.starterOf} wait="No free starter has reached its last day yet." note={r.rates.starterWaiting || r.rates.starterExpired ? `${r.rates.starterWaiting} still waiting, ${r.rates.starterExpired} expired unused.` : ''} />
      <Rate label="Invited friends who came and paid" part={r.rates.friendsPaid} of={r.rates.friendsOf} wait="No accepted invitation has reached its last day yet." />
      <p className="text-sm text-muted">Each rate counts only people whose time is fully over, so it is fair to new guests. It shows what happened after an offer. It does not prove that the offer caused the visit.</p></section>
    <section className="grid gap-4 border-t border-line pt-5"><h2 className="text-2xl">Guests</h2>
      {facts([['Phones that scanned a table', n(g.scans)], ['Free starters claimed', n(g.claims)], ['Free starters used', n(g.starterUsed)], ['First visits by members', n(g.firstVisits)], ['Return visits by members', n(g.returnVisits)], ['New guests brought by friends', n(g.friends)]])}</section>
    <section className="grid gap-4 border-t border-line pt-5"><h2 className="text-2xl">Messages and reviews</h2>
      {facts([['Offers sent', n(m.sent), m.unsure ? `${m.unsure} not confirmed` : undefined], ['Delivered', n(m.delivered)], ['Failed', n(m.failed)], ['Message cost', formatMoney(m.cost)], ['Guests who stopped offers', n(g.optOuts)], ['Google review link opened', n(g.reviewClicks), 'We cannot see if a review was posted']])}</section>
    {r.top.length > 0 && <section className="border-t border-line pt-5"><h2 className="mb-2 text-2xl">Most sold</h2><table className="w-full"><thead className="text-sm text-muted"><tr><th className="py-2 text-left font-semibold">Dish</th><th className="text-right font-semibold">Sold</th><th className="text-right font-semibold">Menu price total</th></tr></thead><tbody className="divide-y divide-line">{r.top.map(t => <tr key={t.name}><td className="py-2">{t.name}</td><td className="num text-right">{t.qty}</td><td className="num text-right">{formatMoney(t.total)}</td></tr>)}</tbody></table></section>}
    {canDownload && <section className="flex flex-wrap items-center gap-4 border-t border-line pt-5"><p className="flex-1 text-muted">One row for each paid bill, to compare with your POS. It has no guest names or numbers.</p><button className="btn-line" disabled={busy} onClick={async () => { setBusy(true); try { const f = await api<{ csv: string; name: string }>('admin/reports/bills', { from: r.from, to: r.to }); saveFile(f.name, f.csv); } catch (e) { setErr((e as Error).message); } setBusy(false); }}>Download bills (CSV)</button></section>}
  </>;
}

function Rate({ label, part, of, wait, note }: { label: string; part: number; of: number; wait: string; note?: string }) {
  const p = of ? Math.round((part / of) * 100) : 0;
  return <div className="grid gap-x-6 gap-y-1 sm:grid-cols-[1fr_16rem] sm:items-center"><div><p>{label}</p>{note && <p className="text-sm text-muted">{note}</p>}</div>
    {of ? <div className="flex items-center gap-3"><div className="h-3 flex-1 overflow-hidden rounded-r bg-line/60" aria-hidden><div className="h-full rounded-r bg-chart" style={{ width: `${p}%` }} /></div><p className="num whitespace-nowrap"><b>{p}%</b> <span className="text-sm text-muted">{part} of {of}</span></p></div> : <p className="text-sm text-muted">{wait}</p>}</div>;
}

/** One column for each day, or each week when the period is long. */
function Chart({ daily }: { daily: R['daily'] }) {
  const [at, setAt] = useState<number | null>(null), weekly = daily.length > 62, size = weekly ? 7 : 1;
  const bars = Array.from({ length: Math.ceil(daily.length / size) }, (_, i) => { const d = daily.slice(i * size, i * size + size); return { from: d[0].day, to: d[d.length - 1].day, sales: d.reduce((a, x) => a + x.sales, 0), bills: d.reduce((a, x) => a + x.bills, 0) }; });
  const high = Math.max(0, ...bars.map(b => b.sales)), low = Math.min(0, ...bars.map(b => b.sales)), rough = (high - low || 100) / 4, ten = 10 ** Math.floor(Math.log10(rough)), step = [1, 2, 5, 10].map(x => x * ten).find(x => x >= rough)!;
  const top = Math.ceil(high / step) * step, bottom = Math.floor(low / step) * step, y = (v: number) => ((top - v) / (top - bottom)) * 100;
  const ticks = Array.from({ length: Math.round((top - bottom) / step) + 1 }, (_, i) => top - i * step), big = Math.max(top, -bottom) >= 1_000_000;
  const tick = (v: number) => { const rs = v / 100; return big && rs ? `${(rs / 1000).toLocaleString('en-US')}K` : rs.toLocaleString('en-US'); };
  const name = (b: (typeof bars)[number]) => (weekly ? `${day(b.from)} to ${day(b.to)}` : day(b.from, { weekday: 'short', day: 'numeric', month: 'short' })), show = at === null ? null : bars[at];
  return <figure className="grid gap-2"><figcaption className="text-sm font-semibold">Sales each {weekly ? 'week' : 'day'} (Rs)</figcaption>
    <div className="flex gap-2"><div className="relative h-52 w-10 shrink-0 text-right text-xs text-muted" aria-hidden>{ticks.map(v => <span key={v} className="num absolute right-0 -translate-y-1/2" style={{ top: `${y(v)}%` }}>{tick(v)}</span>)}</div>
      <div className="relative h-52 flex-1" role="group" tabIndex={0} aria-label={`Sales each ${weekly ? 'week' : 'day'}. Use the left and right arrows to read each one.`} onMouseLeave={() => setAt(null)} onBlur={() => setAt(null)}
        onKeyDown={e => { const d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0; if (d) { e.preventDefault(); setAt(Math.min(bars.length - 1, Math.max(0, (at ?? (d > 0 ? -1 : bars.length)) + d))); } }}>
        {ticks.map(v => <div key={v} aria-hidden className={`absolute inset-x-0 border-t ${v === 0 ? 'border-muted/60' : 'border-line'}`} style={{ top: `${y(v)}%` }} />)}
        <div className="absolute inset-0 flex" aria-hidden>{bars.map((b, i) => <div key={b.from} className="relative h-full flex-1 px-px" onMouseEnter={() => setAt(i)} onClick={() => setAt(i)}>
          <div className={`absolute inset-x-px mx-auto max-w-6 bg-chart ${b.sales < 0 ? 'rounded-b' : 'rounded-t'} ${at !== null && at !== i ? 'opacity-45' : ''}`} style={{ top: `${y(Math.max(0, b.sales))}%`, height: `${Math.abs(y(b.sales) - y(0))}%` }} /></div>)}</div>
        {show && at !== null && <div role="status" className="pointer-events-none absolute top-0 z-10 w-max rounded-xl bg-ink px-3 py-2 text-sm text-cream" style={at < bars.length / 2 ? { left: `${((at + 1) / bars.length) * 100}%`, marginLeft: 6 } : { right: `${(1 - at / bars.length) * 100}%`, marginRight: 6 }}><b className="num block">{formatMoney(show.sales)}</b>{name(show)} · <span className="num">{show.bills}</span> bill{show.bills === 1 ? '' : 's'}</div>}
      </div></div>
    <div className="ml-12 flex justify-between text-xs text-muted" aria-hidden><span>{day(bars[0].from)}</span>{bars.length > 8 && <span>{day(bars[Math.floor(bars.length / 2)].from)}</span>}<span>{day(bars[bars.length - 1].from)}</span></div>
    <details><summary className="min-h-11 cursor-pointer py-2 font-semibold text-olive">Show the numbers</summary><div className="max-h-80 overflow-auto"><table className="w-full"><thead className="text-sm text-muted"><tr><th className="py-1 text-left font-semibold">{weekly ? 'Week' : 'Day'}</th><th className="text-right font-semibold">Bills</th><th className="text-right font-semibold">Sales</th></tr></thead><tbody className="divide-y divide-line">{bars.map(b => <tr key={b.from}><td className="py-1">{name(b)}</td><td className="num text-right">{b.bills}</td><td className="num text-right">{formatMoney(b.sales)}</td></tr>)}</tbody></table></div></details>
  </figure>;
}
