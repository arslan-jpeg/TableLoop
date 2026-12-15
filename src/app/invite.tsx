'use client';
import { useEffect, useState } from 'react';
import { api } from '@/lib/client';
import type { Key } from '@/lib/i18n';
import { Notice } from './ui';
import type { Wallet } from './rewards';

type T = (k: Key, v?: Record<string, string>) => string;

/** The invitation to share, and the place to accept one. Nothing here reads contacts or sends a message for the guest. */
export function InviteCard({ w, t, until, atTable, busy, act }: { w: Wallet; t: T; until: (d: string) => string; atTable: boolean; busy: boolean; act: (fn: () => Promise<unknown>) => Promise<void> }) {
  const key = `tl_invite_${w.businessId}`, [code, setCode] = useState(''), [copied, setCopied] = useState(false), [show, setShow] = useState(false), [canShare, setCanShare] = useState(false);
  useEffect(() => { const c = localStorage.getItem(key) ?? ''; setCode(c); setShow(!!c); setCanShare(typeof navigator.share === 'function'); }, [key]);
  const i = w.invite, p = { p: String(i?.percent ?? 0), place: w.business }, link = i?.code ? `${location.origin}/invite/${i.code}` : '';
  const copy = async () => {
    // The clipboard needs https or localhost, so plain Wi-Fi demos use the older way.
    try { await navigator.clipboard.writeText(link); } catch { const x = document.createElement('textarea'); x.value = link; document.body.append(x); x.select(); document.execCommand('copy'); x.remove(); }
    setCopied(true);
  };
  return <>
    {w.joined && !w.holds.some(h => h.percent) && <Notice>{t('joinedInvite', { name: w.joined.from, p: String(w.joined.percent) })}</Notice>}
    {w.isNew && !w.joined && atTable && (show ? <form className="grid gap-3 rounded-2xl bg-citrus-soft p-5" onSubmit={e => { e.preventDefault(); void act(async () => { await api('invitations/accept', { code }); localStorage.removeItem(key); }); }}>
      <h3 className="font-display text-2xl">{t('haveInvite')}</h3><label><span className="label">{t('inviteCode')}</span><input className="field num uppercase" required minLength={4} maxLength={20} autoComplete="off" value={code} onChange={e => setCode(e.target.value)} /></label><button className="btn-main w-fit" disabled={busy || code.length < 4}>{t('useInvite')}</button></form>
      : <button className="min-h-11 w-fit text-olive underline" onClick={() => setShow(true)}>{t('haveInvite')}</button>)}
    {i && <section className={`rounded-2xl p-5 ${i.status === 'open' ? 'border-2 border-olive bg-paper' : 'bg-line/60'}`}><h3 className="font-display text-2xl">{t('inviteTitle')}</h3>
      {i.status === 'open' ? <><p className="mt-1">{t('inviteText', p)}</p><p className="mt-1">{t('until')} {until(i.expiresAt as unknown as string)}</p><p className="mt-3 text-sm text-muted">{t('inviteCode')}</p><p className="num w-fit text-xl font-bold tracking-wide">{i.code.slice(0, 5)} {i.code.slice(5)}</p>
        <div className="mt-3 flex flex-wrap gap-2">{canShare && <button className="btn-accent" onClick={() => void navigator.share({ text: t('shareText', p), url: link }).catch(() => {})}>{t('shareInvite')}</button>}<button className={canShare ? 'btn-line' : 'btn-accent'} onClick={() => void copy()}>{t('copyLink')}</button></div>{copied && <p role="status" className="mt-2 text-sm font-semibold">{t('linkCopied')}</p>}<p className="mt-2 text-sm text-muted">{t('inviteTerm')}</p></>
        : <p className="mt-1">{t(i.status === 'accepted' ? 'inviteAccepted' : i.status === 'converted' ? 'inviteDone' : 'inviteExpired')}</p>}</section>}
  </>;
}
