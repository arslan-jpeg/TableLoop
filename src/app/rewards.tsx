'use client';
import { useCallback, useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { api, ApiError } from '@/lib/client';
import { formatMoney } from '@/lib/money';
import { setOwnTexts, translate, type Key } from '@/lib/i18n';
import type { getWallet } from '@/server/loyalty';
import { InviteCard } from './invite';
import { Loading, Notice, Sheet } from './ui';

export type Offer = { welcomeOn: boolean; cap: number; days: number; emailClaims: boolean; pointsOn: boolean; perVisit: number; signedIn: boolean; practice: boolean };
export type Wallet = Omit<Awaited<ReturnType<typeof getWallet>>, 'reward' | 'birthdayGift'> & { birthdayGift: { id: string; code: string; cap: number; expiresAt: string; later: boolean } | null; businessId: string; reward: (Omit<NonNullable<Awaited<ReturnType<typeof getWallet>>['reward']>, 'expiresAt'> & { expiresAt: string }) | null };
const MONTHS = Array.from({ length: 12 }, (_, i) => i);

/** Name, number, then a six-digit code. */
export function SignUp({ offer, lang, forReward, onClose, onDone }: { offer: Offer; lang: string; forReward: boolean; onClose: () => void; onDone: () => void }) {
  const t = (k: Key, v?: Record<string, string>) => translate(lang, k, v);
  const [f, set] = useState({ firstName: '', value: '', day: '', month: '', agree: false });
  const [kind, setKind] = useState<'phone' | 'email'>('phone');
  const [sent, setSent] = useState<{ id: string; masked: string } | null>(null), [code, setCode] = useState('');
  const [err, setErr] = useState(''), [busy, setBusy] = useState(false);
  const run = async (fn: () => Promise<void>) => { setBusy(true); setErr(''); try { await fn(); } catch (e) { setErr((e as Error).message); } setBusy(false); };
  const start = () => run(async () => { setSent(await api('verify/start', { kind, value: f.value })); setCode(''); });
  const confirm = () => run(async () => {
    const birthday = f.day && f.month ? { day: Number(f.day), month: Number(f.month) } : null;
    await api('verify/confirm', { id: sent!.id, code, firstName: f.firstName, birthday, whatsapp: f.agree && kind === 'phone', email: f.agree && kind === 'email', lang });
    if (forReward) { try { await api('claims', {}); } catch (e) { if ((e as ApiError).code !== 'PHONE_NEEDED') throw e; } }
    onDone();
  });
  const month = (i: number) => new Date(2000, i, 1).toLocaleDateString(lang === 'ur' ? 'ur-PK' : 'en-GB', { month: 'long' });
  return (
    <Sheet title={t(forReward ? 'offerTitle' : 'openRewards')} onClose={onClose}>
      {!sent ? (
        <form className="grid gap-4" onSubmit={e => { e.preventDefault(); void start(); }}>
          {forReward && <Terms offer={offer} t={t} />}
          <label><span className="label">{t('firstName')}</span><input className="field" dir="auto" required maxLength={40} autoComplete="given-name" value={f.firstName} onChange={e => set({ ...f, firstName: e.target.value })} /></label>
          <label><span className="label">{t(kind === 'phone' ? 'whatsappNumber' : 'email')}</span>
            <input key={kind} className="field" dir="ltr" required type={kind === 'phone' ? 'tel' : 'email'} autoComplete={kind === 'phone' ? 'tel' : 'email'} placeholder={kind === 'phone' ? '0300 1234567' : 'name@example.com'} value={f.value} onChange={e => set({ ...f, value: e.target.value })} /></label>
          {(offer.emailClaims || !forReward) && <button type="button" className="min-h-11 w-fit text-olive underline" onClick={() => { setKind(kind === 'phone' ? 'email' : 'phone'); set({ ...f, value: '', agree: false }); }}>{t(kind === 'phone' ? 'useEmail' : 'usePhone')}</button>}
          <fieldset><legend className="label">{t('birthday')} <span className="font-normal text-muted">({t('optional')})</span></legend><div className="grid grid-cols-2 gap-3">
            <select aria-label={t('day')} className="field" value={f.day} onChange={e => set({ ...f, day: e.target.value })}><option value="">{t('day')}</option>{Array.from({ length: 31 }, (_, i) => <option key={i} value={i + 1}>{i + 1}</option>)}</select>
            <select aria-label={t('month')} className="field" value={f.month} onChange={e => set({ ...f, month: e.target.value })}><option value="">{t('month')}</option>{MONTHS.map(i => <option key={i} value={i + 1}>{month(i)}</option>)}</select></div></fieldset>
          <label className="flex cursor-pointer items-start gap-3"><input type="checkbox" className="mt-1 size-5 shrink-0 accent-olive" checked={f.agree} onChange={e => set({ ...f, agree: e.target.checked })} /><span>{t(kind === 'phone' ? 'agreeWhatsapp' : 'agreeEmail')} <span className="text-sm text-muted">{t('agreeNote')}</span></span></label>
          {err && <Notice kind="error">{err}</Notice>}
          <button className="btn-accent min-h-13" disabled={busy}>{t('sendCode')}</button>
        </form>
      ) : (
        <form className="grid gap-4" onSubmit={e => { e.preventDefault(); void confirm(); }}>
          <label><span className="label">{t('codeSent')} <span className="num">{sent.masked}</span></span><input autoFocus className="field num text-center text-3xl tracking-[.4em]" inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={e => setCode(e.target.value.replace(/\D/g, ''))} /></label>
          {offer.practice && <Notice><span lang="en">Practice mode: no message is sent. The code is in Admin → Demo tools.</span></Notice>}
          {err && <Notice kind="error">{err}</Notice>}
          <button className="btn-accent min-h-13" disabled={busy || code.length !== 6}>{t('confirm')}</button>
          <button type="button" className="btn-line" disabled={busy} onClick={() => { setSent(null); setErr(''); }}>{t('changeNumber')}</button>
        </form>
      )}
    </Sheet>
  );
}

const Terms = ({ offer, t }: { offer: { cap: number; days: number }; t: (k: Key, v?: Record<string, string>) => string }) => (
  <ul className="grid list-disc gap-1 rounded-xl bg-cream py-3 pe-4 ps-8 text-sm"><li>{t('term1')}</li><li>{t('term2', { cap: formatMoney(offer.cap) })}</li><li>{t('term3', { days: String(offer.days) })}</li></ul>
);

/** The reward, points and choices. Used at the table and on the saved wallet page. */
export function WalletView({ lang, refreshKey, atTable, offer, onChanged, restaurant }: { lang: string; refreshKey?: unknown; atTable: boolean; offer?: Offer; onChanged?: () => void; restaurant?: string }) {
  const t = (k: Key, v?: Record<string, string>) => translate(lang, k, v);
  const [w, setW] = useState<Wallet | null>(null), [err, setErr] = useState<ApiError | null>(null), [msg, setMsg] = useState(''), [qr, setQr] = useState(''), [busy, setBusy] = useState(false);
  const load = useCallback(() => api<Wallet>(`wallet?lang=${lang}${restaurant ? `&r=${restaurant}` : ''}`).then(x => { setOwnTexts(lang, x.texts); setW(x); setErr(null); }, setErr), [lang, restaurant]);
  useEffect(() => { void load(); }, [load, refreshKey]);
  const code = w?.reward?.code;
  useEffect(() => { if (code) void QRCode.toString(code, { type: 'svg', margin: 0, color: { dark: '#24251f', light: '#fffdf7' } }).then(setQr); }, [code]);
  const act = async (fn: () => Promise<unknown>) => { setBusy(true); setMsg(''); try { await fn(); onChanged?.(); } catch (e) { setMsg((e as Error).message); } await load(); setBusy(false); };
  if (err && !w) return <div className="p-5"><Notice kind="error">{err.message}</Notice></div>;
  if (!w) return <Loading />;
  const r = w.reward, held = w.holds.find(h => h.status === 'held'), used = w.holds.some(h => h.status === 'committed');
  const next = w.catalog.find(c => c.points > w.points.available);
  const when = r && new Date(r.expiresAt).toLocaleString(lang === 'ur' ? 'ur-PK' : 'en-GB', { timeZone: w.timezone, weekday: 'short', day: 'numeric', month: 'long', hour: 'numeric', minute: '2-digit' });
  return (
    <div className="grid gap-7 px-4 pt-5">
      <h2 className="text-3xl">{t('hello', { name: w.firstName })}</h2>
      {msg && <Notice kind="error">{msg}</Notice>}
      {held && <div className="grid gap-3 rounded-2xl bg-citrus-soft p-4" role="status"><p className="font-semibold">{held.amount > 0 ? t('heldOk', { amount: formatMoney(held.amount) }) : t(held.percent ? 'heldInvite' : held.rewardId ? (held.rewardId === w.birthdayGift?.id ? 'heldNeedDessert' : 'heldNeedStarter') : 'heldNeedDish')}</p>{atTable && <button className="btn-line w-fit" disabled={busy} onClick={() => void act(() => api(`benefits/${held.id}/release`, {}))}>{t('saveForLater')}</button>}</div>}

      {w.birthdayGift && <section className="overflow-hidden rounded-2xl bg-citrus-soft"><div className="grid gap-1 p-5"><h3 className="font-display text-2xl">{t('birthdayGift')}</h3><p>{t('birthdayUntil')} {new Date(new Date(w.birthdayGift.expiresAt).getTime() - 1000).toLocaleDateString(lang === 'ur' ? 'ur-PK' : 'en-GB', { timeZone: w.timezone, weekday: 'long', day: 'numeric', month: 'long' })}</p><p className="num mt-2 font-bold tracking-wide">{w.birthdayGift.code.slice(0, 5)} {w.birthdayGift.code.slice(5)}</p>
        {!w.birthdayGift.later ? <p className="text-sm">{t('birthdayLater')}</p> : atTable && !held && !used && <button className="btn-accent mt-2 w-fit" disabled={busy} onClick={() => void act(() => api('benefits', { rewardId: w.birthdayGift!.id }))}>{t('useNow')}</button>}<p className="mt-2 text-sm text-muted">{t('birthdayTerm', { cap: formatMoney(w.birthdayGift.cap) })}</p></div></section>}
      {!r && offer?.welcomeOn && <section className="rounded-2xl bg-olive p-5 text-cream"><h3 className="font-display text-2xl">{t('offerTitle')}</h3><p className="mt-1 opacity-90">{t('offerSub')}</p><button className="btn-accent mt-4" disabled={busy} onClick={() => void act(() => api('claims', {}))}>{t('claim')}</button></section>}
      {r && <section className={`overflow-hidden rounded-2xl ${r.status === 'active' || r.status === 'pending' ? 'bg-olive text-cream' : 'bg-line/60 text-muted'}`}>
        <div className="p-5"><h3 className="font-display text-2xl">{t('freeStarter')}</h3><p className="mt-1">{r.status === 'redeemed' ? t('rewardUsed') : r.status === 'expired' ? t('rewardExpired') : <>{t('until')} {when}</>}</p></div>
        {(r.status === 'active' || r.status === 'pending') && <div className="flex items-center gap-5 bg-paper p-5 text-ink"><div className="size-28 shrink-0" role="img" aria-label={t('rewardCode')} dangerouslySetInnerHTML={{ __html: qr }} /><div className="min-w-0"><p className="text-sm text-muted">{t('rewardCode')}</p><p className="num text-xl font-bold tracking-wide">{r.code.slice(0, 5)} {r.code.slice(5)}</p>
          {r.status === 'pending' || !r.later ? <p className="mt-2 text-sm">{t('nextVisit')}</p> : atTable && !held && !used && <button className="btn-accent mt-3" disabled={busy} onClick={() => void act(() => api('benefits', { rewardId: r.id }))}>{t('useNow')}</button>}</div></div>}
        {(r.status === 'active' || r.status === 'pending') && <p className="border-t border-line bg-paper px-5 py-3 text-sm text-muted">{t('term1')} {t('term2', { cap: formatMoney(r.cap) })}</p>}
      </section>}

      <InviteCard w={w} t={t} atTable={atTable} busy={busy} act={act} until={d => new Date(d).toLocaleDateString(lang === 'ur' ? 'ur-PK' : 'en-GB', { timeZone: w.timezone, day: 'numeric', month: 'long' })} />

      {w.pointsOn && <section><div className="flex items-baseline gap-3"><p className="num font-display text-6xl leading-none">{w.points.available}</p><p className="text-lg">{t('points')}</p></div>
        <p className="mt-2 text-muted">{next ? t('toNext', { n: String(next.points - w.points.available), item: next.name }) : t('perVisit', { n: String(w.perVisit) })}</p>
        {w.catalog.length > 0 && <ul className="mt-3 divide-y divide-line border-t border-line">{w.catalog.map(c => { const can = w.points.available >= c.points; return <li key={c.id} className="flex min-h-16 items-center gap-3 py-2"><span aria-hidden className="w-8 shrink-0 text-center text-2xl">{c.emoji}</span><span className="flex-1"><span className="block font-semibold">{c.name}</span><span className="text-sm text-muted"><span className="num">{c.points}</span> {t('points')}</span></span>
          {!c.available ? <span className="chip bg-line">{t('soldOut')}</span> : atTable && can && !held && !used ? <button className="btn-accent" disabled={busy} onClick={() => void act(() => api('benefits', { itemId: c.id }))}>{t('useNow')}</button> : !can && <span className="num text-sm text-muted">−{c.points - w.points.available}</span>}</li>; })}</ul>}
        {w.history.length > 0 && <details className="mt-3"><summary className="min-h-11 cursor-pointer py-2 font-semibold text-olive">{t('history')}</summary><ul className="divide-y divide-line">{w.history.map(h => <li key={h.id} className="flex justify-between gap-3 py-2 text-sm"><span>{t(`h_${h.source}` as Key)}{h.note && <> · <span dir="auto">{h.note}</span></>}<span className="block text-muted">{new Date(h.at).toLocaleDateString(lang === 'ur' ? 'ur-PK' : 'en-GB', { timeZone: w.timezone, day: 'numeric', month: 'short' })}</span></span><b className="num">{h.points > 0 ? '+' : ''}{h.points}</b></li>)}</ul></details>}
      </section>}

      <section className="border-t border-line pt-5"><h3 className="font-semibold">{t('messages')}</h3>
        {(['whatsapp', 'email'] as const).filter(ch => w.contacts.some(c => c.kind === (ch === 'whatsapp' ? 'phone' : 'email'))).map(ch => <label key={ch} className="flex min-h-12 cursor-pointer items-center gap-3"><input type="checkbox" className="size-5 shrink-0 accent-olive" checked={w.consent[ch]} disabled={busy} onChange={e => void act(() => api('preferences', { businessId: w.businessId, ...w.consent, [ch]: e.target.checked }, 'PATCH'))} /><span>{t(ch === 'whatsapp' ? 'agreeWhatsapp' : 'agreeEmail')} <span className="num text-sm text-muted">{w.contacts.find(c => c.kind === (ch === 'whatsapp' ? 'phone' : 'email'))?.masked}</span></span></label>)}
        <p className="text-sm text-muted">{t('keepRewards')}</p>
        {!restaurant && <div className="mt-2 flex flex-wrap gap-x-5"><a className="flex min-h-11 items-center text-olive underline" href={`/wallet/${w.businessId}`}>{t('savePage')}</a>{atTable && <button className="min-h-11 text-danger underline" disabled={busy} onClick={() => void act(async () => { await api('wallet/sign-out', {}); location.reload(); })}>{t('signOut')}</button>}</div>}
      </section>
    </div>
  );
}

export function Feedback({ lang }: { lang: string }) {
  const t = (k: Key) => translate(lang, k);
  const [s, setS] = useState<{ sent: boolean; reviewLink: boolean } | null>(null), [rating, setRating] = useState(0), [comment, setComment] = useState(''), [err, setErr] = useState(''), [busy, setBusy] = useState(false);
  useEffect(() => { api('feedback').then(setS, () => {}); }, []);
  if (!s) return null;
  return (
    <section className="card grid gap-4 p-4">
      <div><h2 className="text-2xl">{t('howWas')}</h2><p className="text-muted">{t(s.reviewLink ? 'howWasReview' : 'howWasSub')}</p></div>
      {s.sent ? <Notice kind="ok">{t('thanks')}</Notice> : <form className="grid gap-3" onSubmit={async e => { e.preventDefault(); setBusy(true); setErr(''); try { await api('feedback', { rating, comment }); setS({ ...s, sent: true }); } catch (x) { setErr((x as Error).message); } setBusy(false); }}>
        <div className="flex gap-1" dir="ltr" role="radiogroup" aria-label={t('howWas')}>{[1, 2, 3, 4, 5].map(n => <button key={n} type="button" role="radio" aria-checked={rating === n} aria-label={`${n} / 5`} onClick={() => setRating(n)} className={`grid size-12 place-items-center text-4xl leading-none ${n <= rating ? 'text-citrus' : 'text-line'}`}>★</button>)}</div>
        <label><span className="label">{t('privateNote')}</span><textarea className="field" rows={2} dir="auto" maxLength={1000} value={comment} onChange={e => setComment(e.target.value)} /></label>
        {err && <Notice kind="error">{err}</Notice>}
        <button className="btn-main" disabled={!rating || busy}>{t('sendFeedback')}</button></form>}
      {s.reviewLink && <button className="btn-line" onClick={async () => { const tab = window.open('', '_blank'); try { const { url } = await api('review-clicks', {}); if (tab) { tab.opener = null; tab.location.href = url; } else location.href = url; } catch { tab?.close(); } }}>{t('googleReview')}</button>}
    </section>
  );
}
