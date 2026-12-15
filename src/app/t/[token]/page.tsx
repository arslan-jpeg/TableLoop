'use client';
import { use, useEffect, useState } from 'react';
import { api, ApiError } from '@/lib/client';
import { LANGUAGES, setOwnTexts, translate, type Key } from '@/lib/i18n';
import { Loading, Notice } from '../../ui';

export default function Welcome({ params }: { params: Promise<{ token: string }> }) {
  const { token } = use(params);
  const [info, setInfo] = useState<{ table: string; business: string; languages: string[]; open: boolean; texts: Record<string, Partial<Record<Key, string>>> } | null>(null);
  const [err, setErr] = useState<ApiError | null>(null);
  const [busy, setBusy] = useState(false);
  const [lang, setLang] = useState('en');
  const load = () => { setErr(null); api(`table-links/${token}`).then(x => { for (const k of x.languages) setOwnTexts(k, x.texts[k]); setInfo(x); }, setErr); };
  useEffect(() => { setLang(localStorage.getItem('tl_lang') ?? 'en'); load(); }, [token]); // eslint-disable-line
  const l = info && !info.languages.includes(lang) ? 'en' : lang;
  const t = (k: Key) => translate(l, k);
  const go = async () => {
    setBusy(true); setErr(null);
    try { await api('table-sessions', { token }); localStorage.setItem('tl_lang', l); location.href = '/table'; }
    catch (e) { setErr(e as ApiError); setBusy(false); }
  };
  if (!info) return err ? <main className="mx-auto grid max-w-md gap-4 p-8"><h1 className="text-3xl">We could not open this table</h1><Notice kind="error">{err.message}</Notice><button className="btn-line" onClick={load}>{t('retry')}</button></main> : <Loading />;
  return (
    <main lang={l} dir={LANGUAGES[l].dir} className="flex min-h-dvh flex-col bg-olive text-cream">
      <div className="flex flex-wrap justify-end gap-1 p-4">
        {info.languages.length > 1 && info.languages.map(x => <button key={x} lang={x} aria-pressed={x === l} onClick={() => { setLang(x); localStorage.setItem('tl_lang', x); }} className={`min-h-11 rounded-full px-4 font-semibold ${x === l ? 'bg-cream text-ink' : 'hover:bg-white/10'}`}>{LANGUAGES[x].name}</button>)}
      </div>
      <div className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center px-6">
        <p className="text-lg opacity-85">{t('welcome')}</p>
        <h1 lang="en" dir="ltr" className="text-5xl leading-tight rtl:text-right">{info.business}</h1>
        <p className="mt-6 inline-flex items-baseline gap-3"><span className="text-xl">{t('table')}</span><span className="num font-display text-7xl text-citrus">{info.table}</span></p>
      </div>
      <div className="mx-auto grid w-full max-w-md gap-4 px-6 pb-10">
        <p className="opacity-90">{t('scanIntro')}</p>
        {!info.open && <Notice>{t('suspended')}</Notice>}
        {err && <Notice kind="error">{err.message}</Notice>}
        <button className="btn-accent min-h-14 text-lg" disabled={busy} onClick={go}>{t('viewMenu')}</button>
        <p className="text-sm opacity-75">{t('wrongTable')}</p>
      </div>
    </main>
  );
}
