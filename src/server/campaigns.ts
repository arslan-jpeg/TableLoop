// Rules for reminders: what to say, who may receive it and when.
import type { Q } from './db';
import { AppError } from './errors';
import { digest, isPractice, newRewardCode, normalizeContact, seal } from './vault';
import type { Channel } from './messenger';

export const KINDS = ['welcome_reminder', 'birthday', 'feedback', 'referral'] as const;
export type Kind = (typeof KINDS)[number];

/* ---------- Wording ---------- */
// The restaurant name, the link and the way to stop are always added, so editing the wording cannot remove them.
const DEFAULTS: Record<Kind, Record<string, string>> = {
  welcome_reminder: {
    en: '{{name}}, your free starter with a main course is waiting. Use it before {{expiry}}.',
    ur: '{{name}}، مین کورس کے ساتھ آپ کا مفت اسٹارٹر آپ کا انتظار کر رہا ہے۔ {{expiry}} سے پہلے استعمال کریں۔',
  },
  birthday: {
    en: '{{name}}, your birthday is coming up! Enjoy a free dessert with a main course until the end of {{expiry}}.',
    ur: '{{name}}، آپ کی سالگرہ آ رہی ہے! {{expiry}} تک مین کورس کے ساتھ ایک میٹھا مفت حاصل کریں۔',
  },
  referral: {
    en: '{{name}}, bring a friend who is new to us and you both save on your main course. Your invitation works until {{expiry}}.',
    ur: '{{name}}، کسی ایسے دوست کو لائیں جو پہلی بار آ رہا ہو، اور دونوں مین کورس پر رعایت پائیں۔ آپ کی دعوت {{expiry}} تک ہے۔',
  },
  feedback: { en: '{{name}}, thank you for visiting. How was it? Tell us in one minute.', ur: '{{name}}، تشریف لانے کا شکریہ۔ آپ کا تجربہ کیسا رہا؟ ایک منٹ میں بتائیں۔' },
};
const STOP_LINE: Record<string, string> = { en: 'Reply STOP to opt out.', ur: 'پیغامات بند کرنے کے لیے STOP لکھ کر بھیجیں۔' };
const EMAIL_LINE: Record<string, string> = { en: 'Stop these emails:', ur: 'یہ ای میلز بند کریں:' };

export type Template = { kind: Kind; lang: string; body: string; approved: boolean };
export async function templates(q: Q): Promise<Template[]> {
  const own = (await q.query('select kind, lang, body, approved from message_templates')).rows as Template[];
  return KINDS.flatMap(kind => Object.entries(DEFAULTS[kind]).map(([lang, body]) => own.find(t => t.kind === kind && t.lang === lang)
    // Practice English is ready to use. Everything else waits for a person, and for the provider when live.
    ?? { kind, lang, body, approved: lang === 'en' && isPractice() }));
}
export function checkBody(kind: Kind, body: string) {
  const used = [...body.matchAll(/\{\{(.*?)\}\}/g)].map(m => m[1]), bad = used.find(x => !['name', 'expiry'].includes(x));
  if (bad !== undefined || /\{\{|\}\}/.test(body.replace(/\{\{(name|expiry)\}\}/g, ''))) throw new AppError('INVALID', 'Only {{name}} and {{expiry}} can be filled in.');
  if (kind !== 'feedback' && !used.includes('expiry')) throw new AppError('INVALID', 'Please keep {{expiry}}, so guests know the deadline.');
  if (kind === 'feedback' && used.includes('expiry')) throw new AppError('INVALID', 'A feedback message has no deadline. Please remove {{expiry}}.');
}
export function compose(t: { body: string; lang: string }, v: { business: string; name: string; expiry: string; link: string; channel: Channel; stopLink: string }) {
  const body = t.body.replaceAll('{{name}}', () => v.name).replaceAll('{{expiry}}', () => v.expiry);
  const stop = v.channel === 'whatsapp' ? STOP_LINE[t.lang] ?? STOP_LINE.en : `${EMAIL_LINE[t.lang] ?? EMAIL_LINE.en} ${v.stopLink}`;
  return `${v.business}: ${body} ${v.link}\n${stop}`;
}
export const deadline = (at: Date, lang: string, tz: string, kind: Kind) => new Date(kind === 'birthday' ? at.getTime() - 1000 : at)
  .toLocaleString(lang === 'ur' ? 'ur-PK' : 'en-GB', { timeZone: tz, weekday: 'long', day: 'numeric', month: 'long', ...(kind === 'birthday' ? {} : { hour: 'numeric', minute: '2-digit' }) });

/* ---------- Settings, events and permission ---------- */
export async function campaignSettings(q: Q, businessId: string) {
  const read = async () => (await q.query('select * from campaign_settings where business_id = $1', [businessId])).rows[0];
  const s = await read();
  if (s) return s;
  await q.query('insert into campaign_settings(business_id) values ($1) on conflict do nothing', [businessId]);
  return read();
}
/** Call inside the transaction that made the change. */
export const emit = (q: Q, businessId: string, type: 'reward.issued' | 'visit.completed' | 'welcome.redeemed', subjectId: string) =>
  q.query('insert into outbox_events(business_id, type, subject_id) values ($1,$2,$3) on conflict (type, subject_id) do nothing', [businessId, type, subjectId]);

export const permitted = async (q: Q, guestId: string): Promise<Channel[]> => (await q.query(
  `select c.channel from (select distinct on (channel) channel, granted from consent_events where guest_id = $1 order by channel, id desc) c
   where c.granted and exists (select 1 from verified_contacts v where v.guest_id = $1 and v.kind = case c.channel when 'whatsapp' then 'phone' else 'email' end)
   order by c.channel = 'whatsapp' desc`, [guestId])).rows.map(r => r.channel);

/** Stops queued promotions at once. They are never moved to the guest's other channel. */
export async function optOut(q: Q, businessId: string, guestId: string, channel: Channel, wording: string) {
  const last = (await q.query('select granted from consent_events where guest_id = $1 and channel = $2 order by id desc limit 1', [guestId, channel])).rows[0];
  if (last?.granted !== false) await q.query('insert into consent_events(business_id, guest_id, channel, granted, wording) values ($1,$2,$3,false,$4)', [businessId, guestId, channel, wording]);
  await q.query(`update jobs set status = 'skipped', reason = 'opted_out', updated_at = app_now() where guest_id = $1 and channel = $2 and status = 'waiting'`, [guestId, channel]);
}

/* ---------- Messages and reports coming back from a provider ---------- */
const STOP_WORDS = new Set(['stop', 'stop all', 'stopall', 'unsubscribe', 'cancel', 'end', 'quit', 'opt out', 'band', 'band karo', 'band karen', 'band kardo', 'stop karo', 'mat bhejo', 'بند', 'بند کرو', 'بند کریں', 'بند کر دیں', 'روکیں', 'مت بھیجیں', 'سٹاپ', 'اسٹاپ']);
export const isStop = (text: string) => { const t = text.toLowerCase().normalize('NFKC').replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ').trim(); return STOP_WORDS.has(t) || /^(stop|unsubscribe)\b/.test(t); };
export type Callback = { id: string } & ({ type: 'message'; channel: Channel; from: string; text: string } | { type: 'status'; providerId: string; status: 'sent' | 'delivered' | 'read' | 'failed' });
const RANK = ['sending', 'unknown', 'sent', 'delivered', 'read'];

export async function receive(q: Q, businessId: string, c: Callback) {
  // The same report can arrive many times.
  if (!(await q.query('insert into provider_callbacks(business_id, callback_id) values ($1,$2) on conflict do nothing', [businessId, c.id])).rowCount) return { repeated: true };
  if (c.type === 'message') {
    if (!isStop(c.text)) return { ignored: true };
    const kind = c.channel === 'whatsapp' ? 'phone' : 'email', { value } = normalizeContact(kind, c.channel === 'whatsapp' && /^\d/.test(c.from) && !c.from.startsWith('0') ? `+${c.from}` : c.from);
    const g = (await q.query('select guest_id from verified_contacts where kind = $1 and lookup = $2', [kind, digest('contact', `${businessId}:${kind}:${value}`)])).rows[0];
    if (g) await optOut(q, businessId, g.guest_id, c.channel, 'Guest replied STOP');
    return { stopped: !!g };
  }
  // A late report can move a message forward, never back, and never touches permission.
  const d = (await q.query('select id, job_id, status from deliveries where provider_id = $1 for update', [c.providerId])).rows[0];
  if (!d || d.status === 'failed') return { ignored: true };
  if (c.status === 'failed' ? ['delivered', 'read'].includes(d.status) : RANK.indexOf(c.status) <= RANK.indexOf(d.status)) return { ignored: true };
  await q.query('update deliveries set status = $2 where id = $1', [d.id, c.status]);
  if (c.status === 'failed') await q.query(`update jobs set status = 'failed', reason = 'provider_failed', updated_at = app_now() where id = $1`, [d.job_id]);
  return { ok: true };
}

/* ---------- Birthdays ---------- */
/** Birthdays whose gift window is open: seven days before at 10am, until the day itself. Feb 29 is kept on Feb 28 in other years. */
export function birthdaysOpen(today: string, hour: number) {
  const out: { month: number; day: number; date: string }[] = [];
  for (let i = 0; i <= (hour >= 10 ? 7 : 6); i++) {
    const d = new Date(`${today}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + i);
    const month = d.getUTCMonth() + 1, day = d.getUTCDate(), y = d.getUTCFullYear(), date = d.toISOString().slice(0, 10);
    out.push({ month, day, date });
    if (month === 2 && day === 28 && !(y % 4 === 0 && (y % 100 !== 0 || y % 400 === 0))) out.push({ month: 2, day: 29, date });
  }
  return out;
}

/** Gives each due guest one gift for this birthday, and queues one message about it. Safe to run any number of times. */
export async function issueBirthdayGifts(q: Q, businessId: string) {
  const s = await campaignSettings(q, businessId);
  if (!s.birthday_on) return 0;
  const l = (await q.query(`select timezone as tz, app_today() as today, extract(hour from app_now() at time zone timezone)::int as hour from locations order by name limit 1`)).rows[0];
  let given = 0;
  for (const b of birthdaysOpen(l.today, l.hour)) {
    // Someone joining on their own birthday would otherwise type today's date for an instant free dessert.
    const due = (await q.query(
      `select g.id from guests g where g.birth_month = $1 and g.birth_day = $2 and g.joined_on < $3::date
         and not exists (select 1 from rewards r where r.guest_id = g.id and r.kind = 'birthday' and r.occurrence = extract(year from $3::date))
         and (exists (select 1 from verified_contacts v where v.guest_id = g.id and v.kind = 'phone') or (select email_claims from loyalty_settings)) limit 200`, [b.month, b.day, b.date])).rows;
    for (const g of due) {
      const code = newRewardCode();
      const r = (await q.query(
        `insert into rewards(business_id, guest_id, kind, occurrence, status, code_lookup, code_enc, cap_minor, expires_at)
         values ($1,$2,'birthday', extract(year from $3::date), 'active', $4, $5, $6, ($3::date + 1)::timestamp at time zone $7) on conflict (guest_id, kind, occurrence) do nothing returning id, expires_at`,
        [businessId, g.id, b.date, digest('reward', code), seal(code), s.birthday_cap_minor, l.tz])).rows[0];
      if (!r) continue;
      given++;
      await addJob(q, businessId, g.id, 'birthday', r.id, null, r.expires_at);
    }
  }
  return given;
}

/** due = null means now. */
export async function addJob(q: Q, businessId: string, guestId: string, kind: Kind, subjectId: string, due: Date | null, expires: Date) {
  const channel = (await permitted(q, guestId))[0] ?? null;
  await q.query('insert into jobs(business_id, guest_id, kind, key, subject_id, channel, due_at, expires_at) values ($1,$2,$3,$4,$5,$6,coalesce($7::timestamptz, app_now()),$8) on conflict (business_id, key) do nothing',
    [businessId, guestId, kind, `${kind}:${subjectId}`, subjectId, channel, due, expires]);
}

/** Why a message should no longer go, or null. Checked again at the moment of sending. */
export async function notNeeded(q: Q, j: { kind: Kind; subject_id: string; guest_id: string }): Promise<string | null> {
  if (j.kind === 'referral') {
    const i = (await q.query(`select status, expires_at <= app_now() + interval '1 hour' as late from invitations where id = $1`, [j.subject_id])).rows[0];
    return i?.status !== 'open' ? 'invite_used' : i.late ? 'no_time_left' : null;
  }
  if (j.kind === 'feedback') {
    const v = (await q.query(
      `select v.refunded_at, exists (select 1 from feedback f join guest_sessions s on s.id = f.guest_session_id where s.guest_id = v.guest_id and f.seating_id = v.seating_id) as answered from visits v where v.id = $1`, [j.subject_id])).rows[0];
    return !v || v.refunded_at ? 'visit_refunded' : v.answered ? 'already_answered' : null;
  }
  const r = (await q.query(
    `select r.status, r.expires_at <= app_now() + interval '1 hour' as late,
       exists (select 1 from benefit_holds h where h.reward_id = r.id and h.status <> 'released') as held,
       exists (select 1 from visits v where v.guest_id = r.guest_id and v.completed_at is not null and v.refunded_at is null and v.seating_id <> r.claimed_seating_id) as returned
     from rewards r where r.id = $1`, [j.subject_id])).rows[0];
  if (!r || r.status === 'redeemed' || r.held) return 'already_used';
  if (r.status === 'pending') return 'first_visit_unpaid';
  if (j.kind === 'welcome_reminder' && r.returned) return 'already_returned';
  return r.late ? 'no_time_left' : null;
}
