// Stage 4 routes: reminder settings, wording, recovery, opt-outs and reports from a message provider.
import { createHmac, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { adminTx, tenantTx } from './db';
import { AppError, notFound } from './errors';
import { limit } from './limit';
import { audit } from './orders';
import { campaignSettings, checkBody, compose, KINDS, optOut, receive, templates } from './campaigns';
import { messenger, readStopToken } from './messenger';
import { isPractice, unseal } from './vault';
import { LANGUAGES } from '../lib/i18n';
import type { Kit } from './routes';

const uuid = z.uuid(), int = (min: number, max: number) => z.number().int().min(min).max(max);
const callback = z.discriminatedUnion('type', [
  z.object({ id: z.string().min(1).max(200), type: z.literal('message'), channel: z.enum(['whatsapp', 'email']), from: z.string().max(200), text: z.string().max(5000) }),
  z.object({ id: z.string().min(1).max(200), type: z.literal('status'), providerId: z.string().max(200), status: z.enum(['sent', 'delivered', 'read', 'failed']) }),
]);
/** Seconds since the worker last ran, or null if it never has. */
export const workerAge = () => adminTx(async q => ((await q.query('select extract(epoch from now() - at)::float8 as s from worker_heartbeat')).rows[0]?.s ?? null) as number | null);

export function register({ on, asStaff, BOSS }: Kit) {
  on('GET', 'admin/messages', asStaff(BOSS, async (q, u) => {
    const s = await campaignSettings(q, u.businessId), all = await templates(q), b = (await q.query('select name from businesses')).rows[0].name as string;
    return {
      connected: !!messenger(), practice: isPractice(), workerAge: await workerAge(),
      settings: { welcomeOn: s.welcome_on, birthdayOn: s.birthday_on, feedbackOn: s.feedback_on, referralOn: s.referral_on, birthdayCap: s.birthday_cap_minor, fromHour: s.from_hour, toHour: s.to_hour, gapHours: s.gap_hours, perWeek: s.per_week, whatsappCost: s.whatsapp_cost_minor, emailCost: s.email_cost_minor, monthCap: s.month_cap_minor },
      spent: (await q.query(`select coalesce(sum(cost_minor), 0) as n from deliveries where status <> 'failed' and date_trunc('month', sent_at at time zone l.timezone) = date_trunc('month', app_now() at time zone l.timezone)`.replace('from deliveries', 'from deliveries cross join (select timezone from locations order by name limit 1) l'))).rows[0].n as number,
      templates: all.map(t => ({ ...t, language: LANGUAGES[t.lang]?.name ?? t.lang, dir: LANGUAGES[t.lang]?.dir ?? 'ltr',
        preview: compose(t, { business: b, name: 'Mary', expiry: t.lang === 'ur' ? 'پیر 28 دسمبر' : 'Monday 28 December', link: t.kind === 'feedback' ? '…/table' : '…/wallet', channel: 'whatsapp', stopLink: '' }) })),
      jobs: (await q.query(
        `select j.id, j.kind, j.status, case when j.status = 'waiting' and not exists (select 1 from (select distinct on (channel) channel, granted from consent_events c where c.guest_id = j.guest_id order by channel, id desc) x where x.granted and x.channel = coalesce(j.channel, x.channel)) then 'needs_permission' else j.reason end as reason, j.channel, j.due_at as "dueAt", j.updated_at as "at", g.first_name as name, d.status as delivery, d.masked from jobs j join guests g on g.id = j.guest_id left join deliveries d on d.job_id = j.id
         order by (j.status = 'failed' or d.status = 'unknown') desc, j.status = 'waiting' desc, case when j.status = 'waiting' then j.due_at end, j.updated_at desc limit 60`)).rows,
      incidents: (await q.query(`select id, message, times, last_at as "at", key like 'event:%' as retry from incidents where resolved_at is null order by last_at desc limit 20`)).rows,
    };
  }));
  on('PATCH', 'admin/messages', asStaff(BOSS, async (q, u, c) => {
    const b = z.object({
      welcomeOn: z.boolean(), birthdayOn: z.boolean(), feedbackOn: z.boolean(), referralOn: z.boolean(), birthdayCap: int(100, 100_000_000), fromHour: int(0, 23), toHour: int(1, 24), gapHours: int(1, 720), perWeek: int(1, 7),
      whatsappCost: int(0, 1_000_000), emailCost: int(0, 1_000_000), monthCap: int(0, 100_000_000),
    }).refine(x => x.toHour > x.fromHour, 'The end time must be after the start time.').parse(c.body);
    await campaignSettings(q, u.businessId);
    await q.query(`update campaign_settings set welcome_on=$1, birthday_on=$2, feedback_on=$3, birthday_cap_minor=$4, from_hour=$5, to_hour=$6, gap_hours=$7, per_week=$8, whatsapp_cost_minor=$9, email_cost_minor=$10, month_cap_minor=$11, referral_on=$12`,
      [b.welcomeOn, b.birthdayOn, b.feedbackOn, b.birthdayCap, b.fromHour, b.toHour, b.gapHours, b.perWeek, b.whatsappCost, b.emailCost, b.monthCap, b.referralOn]);
    await audit(q, u, 'messages.settings_saved', b);
    return { ok: true };
  }));
  // Changing the words always removes approval. Approving is a separate step.
  on('POST', 'admin/messages/wording', asStaff(BOSS, async (q, u, c) => {
    const b = z.object({ kind: z.enum(KINDS), lang: z.string().refine(l => l in LANGUAGES, 'Unknown language'), body: z.string().trim().min(10, 'Please write a longer message.').max(500), approve: z.boolean() }).parse(c.body);
    checkBody(b.kind, b.body);
    if (b.approve && !isPractice()) throw new AppError('PROVIDER_APPROVAL', 'WhatsApp has to approve this wording. That is not connected yet.', 409);
    const now = (await templates(q)).find(t => t.kind === b.kind && t.lang === b.lang);
    if (b.approve && now?.body !== b.body) throw new AppError('SAVE_FIRST', 'Please save the wording first, then approve it.', 409);
    await q.query('insert into message_templates(business_id, kind, lang, body, approved) values ($1,$2,$3,$4,$5) on conflict (business_id, kind, lang) do update set body = excluded.body, approved = excluded.approved', [u.businessId, b.kind, b.lang, b.body, b.approve]);
    await audit(q, u, b.approve ? 'message_wording.approved' : 'message_wording.changed', { name: `${b.kind.replace('_', ' ')} (${b.lang})` });
    return { ok: true };
  }));
  // A person decides about a failed or uncertain message. Every rule is checked again before it goes out.
  on('POST', 'admin/messages/jobs/:id', asStaff(BOSS, async (q, u, c) => {
    const { action } = z.object({ action: z.enum(['retry', 'arrived']) }).parse(c.body);
    const j = (await q.query('select id, status from jobs where id = $1 for update', [c.p[0]])).rows[0];
    if (!j) throw notFound('That message');
    const d = (await q.query('select id, status from deliveries where job_id = $1 for update', [j.id])).rows[0];
    if (j.status !== 'failed' && !(j.status === 'sending' && d?.status === 'unknown')) throw new AppError('CHANGED', 'This message has already been dealt with.', 409);
    if (action === 'arrived') {
      if (d?.status !== 'unknown') throw new AppError('CHANGED', 'This message did not arrive.', 409);
      await q.query(`update deliveries set status = 'sent' where id = $1`, [d.id]);
      await q.query(`update jobs set status = 'sent', reason = '', updated_at = app_now() where id = $1`, [j.id]);
    } else {
      if (d) await q.query(`update deliveries set status = 'failed' where id = $1`, [d.id]);
      await q.query(`update jobs set status = 'waiting', reason = 'trying_again', attempts = 0, next_try = now(), updated_at = app_now() where id = $1`, [j.id]);
    }
    if (d) await q.query(`update incidents set resolved_at = now() where key = $1 and resolved_at is null`, [`unknown:${d.id}`]);
    await audit(q, u, action === 'retry' ? 'message.try_again' : 'message.marked_arrived', { id: j.id });
    return { ok: true };
  }));
  on('POST', 'admin/incidents/:id/resolve', asStaff(BOSS, async (q, u, c) => {
    const r = await q.query('update incidents set resolved_at = now() where id = $1 and resolved_at is null returning message, key', [c.p[0]]);
    // Closing the alert about a failed event also runs that event again. Handling an event twice is harmless.
    if (r.rows[0]?.key.startsWith('event:')) await q.query('update outbox_events set failed_at = null, attempts = 0, next_try = now() where type = $1 and failed_at is not null', [r.rows[0].key.slice(6)]);
    if (r.rows[0]) await audit(q, u, 'alert.closed', { name: r.rows[0].message });
    return { ok: true };
  }));
  // Practice only: shows what happens when a guest answers STOP.
  on('POST', 'admin/practice-stop', asStaff(BOSS, async (q, u, c) => {
    if (!isPractice()) throw new AppError('NOT_FOUND', 'Unknown address.', 404);
    const { deliveryId } = z.object({ deliveryId: uuid }).parse(c.body);
    const d = (await q.query(`select d.channel, v.value_enc from deliveries d join verified_contacts v on v.guest_id = d.guest_id and v.kind = case d.channel when 'whatsapp' then 'phone' else 'email' end where d.id = $1`, [deliveryId])).rows[0];
    if (!d) throw notFound('That message');
    await receive(q, u.businessId, { id: `practice-stop:${deliveryId}:${Date.now()}`, type: 'message', channel: d.channel, from: unseal(d.value_enc), text: 'STOP' });
    return { ok: true };
  }));

  /* ---------- Opt-out link in emails ---------- */
  on('POST', 'unsubscribe', async c => {
    limit(`stop:${c.ip}`, 30, 300);
    const t = readStopToken(z.object({ token: z.string().max(300) }).parse(c.body).token);
    if (!t) throw new AppError('BAD_LINK', 'This link is not valid. Please ask the restaurant for help.', 404);
    await tenantTx(t.businessId, q => optOut(q, t.businessId, t.guestId, t.channel, 'Used the stop link'));
    return { ok: true };
  });

  /* ---------- Reports from a message provider ---------- */
  on('POST', 'webhooks/messages', async c => {
    const secret = process.env.WEBHOOK_SECRET;
    if (!secret) throw new AppError('NOT_CONNECTED', 'No message provider is connected.', 503);
    const at = c.req.headers.get('x-tableloop-time') ?? '', got = Buffer.from(c.req.headers.get('x-tableloop-signature') ?? ''), want = Buffer.from(createHmac('sha256', secret).update(`${at}.${c.raw}`).digest('hex'));
    if (got.length !== want.length || !timingSafeEqual(got, want) || !(Math.abs(Date.now() / 1000 - Number(at)) <= 300)) throw new AppError('BAD_SIGNATURE', 'This report could not be verified.', 401);
    const b = z.object({ businessId: uuid, event: callback }).parse(c.body);
    await tenantTx(b.businessId, q => receive(q, b.businessId, b.event));
    return { ok: true };
  });
}
