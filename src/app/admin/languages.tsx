'use client';
import { useCallback, useEffect, useState } from 'react';
import { api, saveFile } from '@/lib/client';
import { LANGUAGES } from '@/lib/i18n';
import type { Row, saveTranslations } from '@/server/translate';
import { Loading, Notice, Sheet } from '../ui';

type Data = { lang: string; rows: Row[]; progress: { total: number; done: number; drafts: number }; csv: string; name: string };
type Preview = Awaited<ReturnType<typeof saveTranslations>>;
const KINDS = { category: 'Category', dish: 'Dish', choice: 'Choice', option: 'Option', screen: 'Screen text' };
const PAGE = 40;

export function Languages({ enabled, act }: { enabled: string[]; act: (fn: () => Promise<unknown>, done: string) => Promise<boolean> }) {
  const [lang, setLang] = useState(enabled.find(l => l !== 'en') ?? 'ur'), [d, setD] = useState<Data | null>(null), [err, setErr] = useState('');
  const [show, setShow] = useState<'missing' | 'draft' | 'all'>('missing'), [find, setFind] = useState(''), [page, setPage] = useState(0);
  const [file, setFile] = useState<{ csv: string; preview: Preview } | null>(null), [checked, setChecked] = useState(false);
  const load = useCallback(() => api<Data>(`admin/translations?lang=${lang}`).then(x => { setD(x); setErr(''); }, e => setErr(e.message)), [lang]);
  useEffect(() => { setD(null); setPage(0); void load(); }, [load]);
  const go = async (fn: () => Promise<unknown>, done: string) => { const ok = await act(fn, done); await load(); return ok; };
  const L = LANGUAGES[lang], list = (d?.rows ?? []).filter(r => (show === 'all' || (show === 'draft' ? r.text && !r.approved : !r.text)) && (!find || `${r.en} ${r.text}`.toLowerCase().includes(find.toLowerCase())));
  const drafts = d?.rows.filter(r => r.text && !r.approved) ?? [];
  return <>
    <div className="flex flex-wrap items-end gap-4"><label><span className="label">Language</span><select className="field w-auto" value={lang} onChange={e => setLang(e.target.value)}>{Object.entries(LANGUAGES).filter(([k]) => k !== 'en').map(([k, v]) => <option key={k} value={k}>{v.name}{enabled.includes(k) ? '' : ' (off)'}</option>)}</select></label>
      {d && <p className="flex-1 pb-2"><b className="num">{Math.floor((d.progress.done / d.progress.total) * 100)}%</b> ready: <span className="num">{d.progress.done}</span> of <span className="num">{d.progress.total}</span> texts{d.progress.drafts > 0 && <>, <span className="num">{d.progress.drafts}</span> draft{d.progress.drafts === 1 ? '' : 's'}</>}. Guests see English for the rest.</p>}</div>
    {!enabled.includes(lang) && <Notice>Guests cannot choose {L.name} yet. Turn it on in Settings when you are happy with the texts.</Notice>}
    {err && <Notice kind="error">{err}</Notice>}
    <section className="card grid gap-3 p-5"><h2 className="text-2xl">Translate in a spreadsheet</h2><p className="text-muted">Download the file, fill in the “translation” and “description” columns, then upload it. You see a preview first. Empty cells change nothing.</p>
      <div className="flex flex-wrap gap-3"><button className="btn-line" disabled={!d} onClick={() => d && saveFile(d.name, d.csv)}>Download file</button>
        <label className="btn-main cursor-pointer focus-within:outline-3 focus-within:outline-citrus">Upload file<input type="file" accept=".csv,text/csv" className="sr-only" onChange={async e => { const f = e.target.files?.[0]; e.target.value = ''; if (!f) return; setErr(''); try { const csv = await f.text(); setChecked(false); setFile({ csv, preview: await api('admin/translations', { lang, csv, approved: false, apply: false }) }); } catch (x) { setErr((x as Error).message); } }} /></label></div></section>
    {!d ? !err && <Loading /> : <section><div className="flex flex-wrap items-end gap-2"><h2 className="mr-auto text-2xl">All texts</h2>
        {([['missing', `Missing ${d.progress.total - d.progress.done - d.progress.drafts}`], ['draft', `Drafts ${d.progress.drafts}`], ['all', 'All']] as const).map(([k, label]) => <button key={k} aria-pressed={show === k} className={`min-h-11 rounded-full border px-4 font-semibold ${show === k ? 'border-olive bg-olive text-cream' : 'border-line bg-paper'}`} onClick={() => { setShow(k); setPage(0); }}>{label}</button>)}
        <input type="search" className="field w-44" placeholder="Find a text" aria-label="Find a text" value={find} onChange={e => { setFind(e.target.value); setPage(0); }} /></div>
      {show === 'draft' && drafts.length > 0 && <div className="mt-3 flex flex-wrap items-center gap-3 rounded-xl bg-citrus-soft px-4 py-3"><p className="flex-1">Guests do not see drafts. Ask a fluent person to read them first.</p><button className="btn-main" onClick={() => { if (confirm(`Has a fluent person read all ${drafts.length} drafts in ${L.name}?`)) void go(() => api('admin/translations', { lang, approved: true, apply: true, rows: drafts.map(r => ({ id: r.id, text: r.text, desc: r.desc })) }), 'Drafts approved. Guests can see them now.'); }}>Approve all drafts</button></div>}
      {!list.length && <p className="py-8 text-center text-muted">{find ? 'Nothing matches.' : show === 'missing' ? 'Nothing is missing.' : 'There are no drafts.'}</p>}
      <ul className="mt-2 divide-y divide-line">{list.slice(page * PAGE, page * PAGE + PAGE).map(r => <Line key={`${lang}${r.id}${r.text}${r.approved}`} r={r} lang={lang} save={(text, desc) => go(() => api('admin/translations', { lang, approved: true, apply: true, rows: [{ id: r.id, text, desc }] }), 'Translation saved.')} />)}</ul>
      {list.length > PAGE && <div className="mt-3 flex items-center justify-center gap-4"><button className="btn-line" disabled={!page} onClick={() => setPage(page - 1)}>Back</button><span className="num">{page + 1} of {Math.ceil(list.length / PAGE)}</span><button className="btn-line" disabled={(page + 1) * PAGE >= list.length} onClick={() => setPage(page + 1)}>Next</button></div>}</section>}
    {file && <Sheet title={`Preview: ${L.name}`} onClose={() => setFile(null)}><div className="grid gap-4">
      {file.preview.errors.length ? <><Notice kind="error">{file.preview.errors.length} row{file.preview.errors.length === 1 ? ' needs' : 's need'} fixing. Nothing has been saved.</Notice><ul className="max-h-72 divide-y divide-line overflow-auto">{file.preview.errors.map((e, i) => <li key={i} className="py-2"><b className="num">Row {e.line}</b> {e.message}</li>)}</ul></>
        : !file.preview.changed ? <p>This file has no changes.</p> : <><p><b className="num">{file.preview.changed}</b> text{file.preview.changed === 1 ? '' : 's'} will change. For example:</p><ul className="divide-y divide-line">{file.preview.sample.map((x, i) => <li key={i} className="flex justify-between gap-4 py-2"><span>{x.en}</span><span lang={lang} dir={L.dir}>{x.text}</span></li>)}</ul>
          <label className="flex cursor-pointer items-start gap-3"><input type="checkbox" className="mt-1 size-5 shrink-0 accent-olive" checked={checked} onChange={e => setChecked(e.target.checked)} /><span>A fluent person has checked this file<span className="block text-sm text-muted">If you leave this empty, the texts are saved as drafts and guests keep seeing English.</span></span></label>
          <button className="btn-accent" onClick={() => void go(() => api('admin/translations', { lang, csv: file.csv, approved: checked, apply: true }), checked ? 'Translations saved. Guests can see them now.' : 'Saved as drafts.').then(ok => ok && setFile(null))}>{checked ? 'Save and show to guests' : 'Save as drafts'}</button></>}</div></Sheet>}
  </>;
}

function Line({ r, lang, save }: { r: Row; lang: string; save: (text: string, desc: string) => Promise<boolean> }) {
  const [text, setText] = useState(r.text), [desc, setDesc] = useState(r.desc), dir = LANGUAGES[lang].dir, changed = text !== r.text || desc !== r.desc || (!!r.text && !r.approved);
  return <li><form className="grid gap-3 py-3 sm:grid-cols-[1fr_1fr_auto] sm:items-start" onSubmit={e => { e.preventDefault(); void save(text, desc); }}>
    <div><p>{r.en}</p>{r.enDesc && <p className="text-sm text-muted">{r.enDesc}</p>}<p className="text-sm text-muted">{KINDS[r.kind]}{r.text && !r.approved && <span className="chip ml-2 bg-citrus-soft text-ink">Draft</span>}</p></div>
    <div className="grid gap-2"><input className="field" lang={lang} dir={dir} aria-label={`Translation of ${r.en}`} maxLength={r.kind === 'screen' ? 400 : 80} value={text} onChange={e => setText(e.target.value)} />{r.enDesc && <input className="field" lang={lang} dir={dir} placeholder="Description" aria-label={`Translated description of ${r.en}`} maxLength={300} value={desc} onChange={e => setDesc(e.target.value)} />}</div>
    <button className="btn-line" disabled={!text.trim() || !changed}>{r.text && !r.approved && text === r.text && desc === r.desc ? 'Approve' : 'Save'}</button></form></li>;
}
