'use client';
import { useCallback, useEffect, useState } from 'react';
import { api } from '@/lib/client';
import { formatMoney } from '@/lib/money';
import { Loading, Notice } from '../ui';

type S = { welcomeOn: boolean; birthdayOn: boolean; feedbackOn: boolean; referralOn: boolean; birthdayCap: number; fromHour: number; toHour: number; gapHours: number; perWeek: number; whatsappCost: number; emailCost: number; monthCap: number };
type T = { kind: string; lang: string; body: string; approved: boolean; language: string; dir: 'ltr' | 'rtl'; preview: string };
type J = { id: string; kind: string; status: string; reason: string; channel: string | null; dueAt: string; at: string; name: string; delivery: string | null; masked: string | null };
type Data = { connected: boolean; practice: boolean; workerAge: number | null; settings: S; spent: number; templates: T[]; jobs: J[]; incidents: { id: string; message: string; times: number; at: string; retry: boolean }[] };
type Act = (fn: () => Promise<unknown>, done: string) => Promise<boolean>;

const KIND: Record<string, string> = { welcome_reminder: 'Free starter reminder', birthday: 'Birthday gift', feedback: 'Feedback request', referral: 'Bring a friend' };
const REASON: Record<string, string> = {
  needs_permission: 'It goes only if the guest agrees to messages', opted_out: 'The guest asked to stop', no_permission: 'The guest did not agree to messages', already_used: 'The gift was already used', invite_used: 'The invitation is already used', guest_deleted: 'The guest was deleted', already_returned: 'The guest already came back', first_visit_unpaid: 'The first visit was never paid',
  already_answered: 'The guest already gave feedback', visit_refunded: 'The visit was refunded', no_time_left: 'No allowed time before the deadline', paused: 'This reminder is turned off', quiet_hours: 'Waiting for allowed hours',
  too_many_messages: 'The guest had a message recently', cost_limit: 'The monthly cost limit is reached', wording_not_approved: 'The wording is not approved', not_connected: 'Messages are not connected', trying_again: 'Trying again soon',
  provider_failed: 'It could not be sent', provider_declined: 'The provider chose not to deliver it',
};
const when = (s: string) => new Date(s).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const hour = (h: number) => new Date(2000, 0, 1, h % 24).toLocaleTimeString('en-GB', { hour: 'numeric', hour12: true });
const num = (s: string) => (/^\d+(\.\d+)?$/.test(s.trim()) ? Number(s) : NaN);

export function Messages({ act }: { act: Act }) {
  const [d, setD] = useState<Data | null>(null), [err, setErr] = useState('');
  const load = useCallback(() => api<Data>('admin/messages').then(setD, e => setErr(e.message)), []);
  useEffect(() => { void load(); const t = setInterval(() => void load(), 5000); return () => clearInterval(t); }, [load]);
  const go: Act = async (fn, done) => { const ok = await act(fn, done); await load(); return ok; };
  if (!d) return err ? <Notice kind="error">{err}</Notice> : <Loading />;
  const stopped = d.workerAge === null || d.workerAge > 120;
  return <>
    <p>{d.practice ? 'Practice mode: messages go to the practice inbox in Demo tools. Nothing is really sent.' : d.connected ? 'Messages are connected.' : 'WhatsApp and email are not connected yet, so no reminders go out.'}</p>
    {stopped && <Notice kind="error">Reminders are not running. Restart TableLoop, or ask for help if this message stays.</Notice>}
    {d.incidents.length > 0 && <section><h2 className="mb-2 text-2xl">Needs attention</h2><ul className="grid gap-2">{d.incidents.map(i => <li key={i.id} className="flex flex-wrap items-center gap-3 rounded-xl bg-danger-soft px-4 py-2"><span className="flex-1">{i.message}<span className="num block text-sm text-muted">{when(i.at)}{i.times > 1 ? ` · ${i.times} times` : ''}</span></span><button className="btn-line" onClick={() => void go(() => api(`admin/incidents/${i.id}/resolve`, {}), i.retry ? 'It will be tried again.' : 'Alert closed.')}>{i.retry ? 'Try again' : 'Close'}</button></li>)}</ul></section>}

    <section><h2 className="text-2xl">Messages</h2><p className="mb-2 text-muted">Guests get a message only if they agreed to it.</p>
      {!d.jobs.length && <p className="rounded-2xl border border-dashed border-line p-5 text-center text-muted">Nothing planned yet. The first message is planned when a guest claims a free starter or pays a bill.</p>}
      <ul className="divide-y divide-line">{d.jobs.map(j => { const unsure = j.delivery === 'unknown' && j.status === 'sending'; return <li key={j.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 py-2.5">
        <span className="min-w-56 flex-1"><b>{KIND[j.kind]}</b> for <span dir="auto">{j.name}</span><span className="block text-sm text-muted">{j.status === 'waiting' ? `Planned for ${when(j.dueAt)}${j.reason ? `. ${REASON[j.reason] ?? j.reason}` : ''}` : j.status === 'sent' ? `${j.channel === 'email' ? 'Email' : 'WhatsApp'} to ${j.masked}, ${when(j.at)}` : unsure ? 'We cannot tell if it arrived' : REASON[j.reason] ?? j.reason}</span></span>
        {j.status === 'failed' || unsure ? <span className="flex flex-wrap gap-2">{unsure && <button className="btn-line" onClick={() => void go(() => api(`admin/messages/jobs/${j.id}`, { action: 'arrived' }), 'Marked as arrived.')}>It arrived</button>}<button className="btn-main" onClick={() => void go(() => api(`admin/messages/jobs/${j.id}`, { action: 'retry' }), 'It will be tried again.')}>Try again</button></span>
          : <span className={`chip ${j.status === 'sent' ? 'bg-olive-soft text-olive' : j.status === 'waiting' || j.status === 'sending' ? 'bg-citrus-soft' : 'bg-line'}`}>{j.status === 'sent' ? (j.delivery === 'read' ? 'Read' : j.delivery === 'delivered' ? 'Delivered' : d.practice ? 'In practice inbox' : 'Sent') : j.status === 'waiting' ? (j.reason === 'needs_permission' ? 'On hold' : 'Planned') : j.status === 'sending' ? 'Sending' : 'Not sent'}</span>}</li>; })}</ul></section>

    <Rules key={JSON.stringify(d.settings)} s={d.settings} spent={d.spent} act={go} />
    <section className="border-t border-line pt-5"><h2 className="text-2xl">Wording</h2><p className="mb-3 text-muted">The restaurant name, the link and how to stop are added for you. Use {'{{name}}'} and {'{{expiry}}'} where the guest&apos;s name and deadline go.</p>
      <div className="grid gap-5">{d.templates.map(t => <Wording key={`${t.kind}${t.lang}${t.body}${t.approved}`} t={t} practice={d.practice} act={go} />)}</div></section>
  </>;
}

function Rules({ s, spent, act }: { s: S; spent: number; act: Act }) {
  const [f, set] = useState({ ...s, birthdayCap: String(s.birthdayCap / 100), gapHours: String(s.gapHours), perWeek: String(s.perWeek), whatsappCost: String(s.whatsappCost / 100), emailCost: String(s.emailCost / 100), monthCap: String(s.monthCap / 100) });
  const box = (k: 'welcomeOn' | 'birthdayOn' | 'feedbackOn' | 'referralOn', label: string, hint: string) => <label className="flex cursor-pointer items-start gap-3 py-1.5"><input type="checkbox" className="mt-1 size-5 shrink-0 accent-olive" checked={f[k]} onChange={e => set({ ...f, [k]: e.target.checked })} /><span><b>{label}</b><span className="block text-sm text-muted">{hint}</span></span></label>;
  const field = (k: 'birthdayCap' | 'gapHours' | 'perWeek' | 'whatsappCost' | 'emailCost' | 'monthCap', label: string) => <label><span className="label">{label}</span><input className="field num" inputMode="decimal" required value={f[k]} onChange={e => set({ ...f, [k]: e.target.value })} /></label>;
  const hours = (k: 'fromHour' | 'toHour', label: string, from: number) => <label><span className="label">{label}</span><select className="field" value={f[k]} onChange={e => set({ ...f, [k]: Number(e.target.value) })}>{Array.from({ length: 24 }, (_, i) => i + from).map(h => <option key={h} value={h}>{h === 24 ? 'midnight' : hour(h)}</option>)}</select></label>;
  return <form className="grid max-w-2xl gap-4 border-t border-line pt-5" onSubmit={e => { e.preventDefault(); const m = (x: string) => Math.round(num(x) * 100); void act(() => api('admin/messages', { ...f, birthdayCap: m(f.birthdayCap), gapHours: num(f.gapHours), perWeek: num(f.perWeek), whatsappCost: m(f.whatsappCost), emailCost: m(f.emailCost), monthCap: m(f.monthCap) }, 'PATCH'), 'Message settings saved.'); }}>
    <h2 className="text-2xl">Reminders</h2>
    <div>{box('welcomeOn', 'Free starter reminder', 'Sent halfway to the deadline, if the guest has not come back.')}{box('birthdayOn', 'Birthday gift', 'A free dessert with a main course, given 7 days before the birthday.')}{box('feedbackOn', 'Feedback request', 'Sent 2 hours after paying, if the guest has not answered yet.')}{box('referralOn', 'Bring a friend', 'Sent a day after a guest uses the free starter, if the invitation is still unused.')}</div>
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">{hours('fromHour', 'Send from', 0)}{hours('toHour', 'Send until', 1)}{field('birthdayCap', 'Most a dessert can be worth (Rs)')}{field('gapHours', 'Hours between messages')}{field('perWeek', 'Most per guest each week')}{field('monthCap', 'Monthly cost limit (Rs)')}{field('whatsappCost', 'Cost of one WhatsApp (Rs)')}{field('emailCost', 'Cost of one email (Rs)')}</div>
    <p className="text-sm text-muted">Estimated cost this month: <b className="num">{formatMoney(spent)}</b>. The prices are guesses. Put in your provider&apos;s real prices before going live.</p>
    <button className="btn-accent w-fit">Save message settings</button></form>;
}

function Wording({ t, practice, act }: { t: T; practice: boolean; act: Act }) {
  const [body, setBody] = useState(t.body), changed = body.trim() !== t.body;
  const save = (approve: boolean) => act(() => api('admin/messages/wording', { kind: t.kind, lang: t.lang, body: body.trim(), approve }), approve ? 'Wording approved.' : 'Wording saved. Approve it before it is used.');
  return <div className="grid gap-x-6 gap-y-2 md:grid-cols-2"><label><span className="label">{KIND[t.kind]}, <span lang={t.lang}>{t.language}</span></span><textarea className="field" rows={3} lang={t.lang} dir={t.dir} maxLength={500} value={body} onChange={e => setBody(e.target.value)} /></label>
    <div><p className="label">What the guest sees</p><p lang={t.lang} dir={t.dir} className="rounded-2xl rounded-ss-sm bg-olive-soft px-4 py-3 whitespace-pre-line">{t.preview}</p></div>
    <div className="flex flex-wrap items-center gap-3">{changed ? <button className="btn-main" onClick={() => void save(false)}>Save wording</button> : t.approved ? <span className="chip bg-olive-soft text-olive">Approved</span> : <><span className="chip bg-citrus-soft">Not approved</span>{practice && <button className="btn-line" onClick={() => void save(true)}>I have checked it, approve</button>}</>}{!t.approved && !changed && t.lang !== 'en' && <span className="text-sm text-muted">Guests get the English one until then.</span>}</div></div>;
}
