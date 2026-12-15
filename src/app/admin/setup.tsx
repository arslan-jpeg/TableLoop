'use client';
import { useState } from 'react';
import { api, saveFile } from '@/lib/client';
import { formatMoney } from '@/lib/money';
import type { importMenu } from '@/server/menu-import';
import { Notice, Sheet } from '../ui';

type Act = (fn: () => Promise<unknown>, done: string) => Promise<boolean>;
type Step = { title: string; text: string; done: boolean; tab?: string; href?: string; mark?: 'qr' };

/** The steps a new restaurant needs before its first real order. */
export function SetupGuide({ steps, go, act }: { steps: Step[]; go: (tab: string) => void; act: Act }) {
  const left = steps.filter(s => !s.done).length, next = steps.findIndex(s => !s.done);
  return <section className="card p-5"><div className="flex flex-wrap items-baseline gap-3"><h2 className="mr-auto text-2xl">{left ? 'Get ready for your first order' : 'You are ready for guests'}</h2><p className="text-muted"><span className="num">{steps.length - left}</span> of <span className="num">{steps.length}</span> done</p></div>
    <ol className="mt-3 divide-y divide-line">{steps.map((s, i) => <li key={s.title} className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3">
      <span aria-hidden className={`grid size-8 shrink-0 place-items-center rounded-full font-semibold ${s.done ? 'bg-olive text-cream' : 'border border-line'}`}>{s.done ? '✓' : i + 1}</span>
      <div className="min-w-52 flex-1"><p className={s.done ? 'text-muted' : 'font-semibold'}>{s.title}<span className="sr-only">{s.done ? ' (done)' : ' (to do)'}</span></p>{!s.done && <p className="text-sm text-muted">{s.text}</p>}</div>
      {!s.done && s.mark && <button className="btn-line" onClick={() => void act(() => api('admin/setup', { step: s.mark, done: true }), 'Marked as done.')}>Done</button>}
      {!s.done && (s.href ? <a className={i === next ? 'btn-accent' : 'btn-line'} href={s.href}>Open</a> : <button className={i === next ? 'btn-accent' : 'btn-line'} onClick={() => go(s.tab!)}>Open</button>)}</li>)}</ol>
    <button className="mt-2 min-h-11 text-olive underline" onClick={() => void act(() => api('admin/setup', { step: 'hidden', done: true }), 'The setup guide is hidden. You can show it again in Settings.')}>Hide this guide</button></section>;
}

type Preview = Awaited<ReturnType<typeof importMenu>>;
const WHAT = { add: 'New', update: 'Changed', same: 'No change', error: 'Fix this' };
export function MenuFile({ act }: { act: Act }) {
  const [f, setF] = useState<{ csv: string; p: Preview } | null>(null), [err, setErr] = useState(''), [busy, setBusy] = useState(false);
  return <>
    <button className="btn-line" onClick={async () => { setErr(''); try { const x = await api<{ csv: string; name: string }>('admin/menu-file'); saveFile(x.name, x.csv); } catch (e) { setErr((e as Error).message); } }}>Download menu</button>
    <label className="btn-line cursor-pointer focus-within:outline-3 focus-within:outline-citrus">Upload menu<input type="file" accept=".csv,text/csv" className="sr-only" onChange={async e => { const x = e.target.files?.[0]; e.target.value = ''; if (!x) return; setErr(''); try { const csv = await x.text(); setF({ csv, p: await api('admin/menu-file', { csv, apply: false }) }); } catch (y) { setErr((y as Error).message); } }} /></label>
    {err && <div className="w-full"><Notice kind="error">{err}</Notice></div>}
    {f && <Sheet wide title="Check your menu file" onClose={() => setF(null)}><div className="grid gap-4">
      {f.p.errors ? <Notice kind="error">{f.p.errors} row{f.p.errors === 1 ? ' needs' : 's need'} fixing. Nothing has been saved. Correct the file and upload it again.</Notice>
        : <p><b className="num">{f.p.add}</b> new, <b className="num">{f.p.update}</b> changed, <b className="num">{f.p.same}</b> without changes.{f.p.categories.length > 0 && <> New categories: {f.p.categories.join(', ')}.</>} Dishes that are not in the file stay as they are.</p>}
      <div className="max-h-96 overflow-auto"><table className="w-full text-left"><thead className="text-sm text-muted"><tr><th className="py-2 pr-3 font-semibold">Row</th><th className="pr-3 font-semibold">Dish</th><th className="pr-3 text-right font-semibold">Price</th><th className="font-semibold">Result</th></tr></thead><tbody className="divide-y divide-line">{[...f.p.rows].sort((a, b) => Number(b.action === 'error') - Number(a.action === 'error')).map(r => <tr key={r.line}><td className="num py-2 pr-3">{r.line}</td><td className="pr-3">{r.name || '—'}</td><td className="num pr-3 text-right">{r.price ? formatMoney(r.price) : '—'}</td><td className={r.action === 'error' ? 'text-danger' : r.action === 'same' ? 'text-muted' : ''}>{r.message || WHAT[r.action]}</td></tr>)}</tbody></table></div>
      <p className="text-sm text-muted">New dishes, and dishes whose description or allergens changed, need an allergen check in this list before guests see allergen facts.</p>
      <button className="btn-accent" disabled={busy || f.p.errors > 0 || !(f.p.add + f.p.update)} onClick={async () => { setBusy(true); if (await act(() => api('admin/menu-file', { csv: f.csv, apply: true }), 'Menu saved.')) setF(null); else setErr('The menu was not saved. Upload the file again.'); setBusy(false); }}>Save to my menu</button></div></Sheet>}
  </>;
}

export function ChangePassword() {
  const blank = { current: '', next: '' }, [f, set] = useState(blank), [msg, setMsg] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  return <form className="grid max-w-2xl gap-3 border-t border-line pt-6 sm:grid-cols-2" onSubmit={async e => { e.preventDefault(); try { await api('me/password', f); set(blank); setMsg({ kind: 'ok', text: 'Password changed. Other devices were signed out.' }); } catch (x) { setMsg({ kind: 'error', text: (x as Error).message }); } }}>
    <h2 className="text-2xl sm:col-span-2">Your password</h2>
    <label><span className="label">Current password</span><input className="field" type="password" required autoComplete="current-password" value={f.current} onChange={e => set({ ...f, current: e.target.value })} /></label>
    <label><span className="label">New password, at least 10 characters</span><input className="field" type="password" required minLength={10} autoComplete="new-password" value={f.next} onChange={e => set({ ...f, next: e.target.value })} /></label>
    {msg && <div className="sm:col-span-2"><Notice kind={msg.kind}>{msg.text}</Notice></div>}<button className="btn-line w-fit">Change password</button></form>;
}
