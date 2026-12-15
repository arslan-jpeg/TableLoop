'use client';
import { use, useEffect, useState } from 'react';
import { api, ApiError } from '@/lib/client';
import { LANGUAGES, translate, type Key } from '@/lib/i18n';
import type { showInvitation } from '@/server/referrals';
import { Loading, Notice } from '../../ui';

type Info = Omit<Awaited<ReturnType<typeof showInvitation>>, 'expiresAt'> & { expiresAt: string };

/** A friend opens this from a shared link. It explains the offer. Accepting happens at the table. */
export default function Invite({ params }: { params: Promise<{ code: string }> }) {
  const { code } = use(params);
  const [i, setI] = useState<Info | null>(null), [err, setErr] = useState<ApiError | null>(null), [lang, setLang] = useState('en');
  useEffect(() => {
    setLang(localStorage.getItem('tl_lang') ?? 'en');
    api<Info>(`invitations/${code}`).then(x => { setI(x); if (x.usable) localStorage.setItem(`tl_invite_${x.businessId}`, code); }, setErr);
  }, [code]);
  if (!i) return err ? <main className="mx-auto grid max-w-md gap-4 p-8"><h1 className="text-3xl">We could not open this invitation</h1><Notice kind="error">{err.message}</Notice></main> : <Loading />;
  const l = i.languages.includes(lang) ? lang : 'en', t = (k: Key, v?: Record<string, string>) => translate(l, k, v), v = { name: i.from, p: String(i.percent) };
  return (
    <main lang={l} dir={LANGUAGES[l].dir} className="flex min-h-dvh flex-col bg-olive text-cream">
      <div className="flex flex-wrap justify-end gap-1 p-4">{i.languages.length > 1 && i.languages.map(x => <button key={x} lang={x} aria-pressed={x === l} onClick={() => { setLang(x); localStorage.setItem('tl_lang', x); }} className={`min-h-11 rounded-full px-4 font-semibold ${x === l ? 'bg-cream text-ink' : 'hover:bg-white/10'}`}>{LANGUAGES[x]?.name ?? x}</button>)}</div>
      <div className="mx-auto grid w-full max-w-md flex-1 content-center gap-5 px-6 pb-10">
        <div><p className="text-lg opacity-85">{t('invitedBy', v)}</p><h1 lang="en" dir="ltr" className="font-display text-5xl leading-tight rtl:text-right">{i.place}</h1></div>
        {i.usable ? <>
          <p className="text-lg">{t('inviteText', v)}</p>
          <ol className="grid gap-3">{(['inviteStep1', 'inviteStep2', 'inviteStep3'] as const).map((k, n) => <li key={k} className="flex gap-4"><span aria-hidden className="num font-display text-3xl leading-none text-citrus">{n + 1}</span><span>{t(k, v)}</span></li>)}</ol>
          <div className="rounded-2xl bg-cream p-5 text-ink"><p className="text-sm text-muted">{t('inviteCode')}</p><p className="num w-fit text-2xl font-bold tracking-wide">{code.slice(0, 5)} {code.slice(5)}</p><p className="mt-2">{t('until')} {new Date(i.expiresAt).toLocaleDateString(l === 'ur' ? 'ur-PK' : 'en-GB', { timeZone: i.timezone, day: 'numeric', month: 'long', year: 'numeric' })}</p></div>
          <p className="text-sm opacity-80">{t('inviteSaved')} {t('inviteTerm')}</p>
        </> : <Notice>{t('inviteClosed')}</Notice>}
      </div>
    </main>
  );
}
