// The background worker. See docs/AUTOMATION.md for each job.
// Any number of copies may run together: each step takes a lock for its restaurant, and every send is recorded before it starts.
import { adminTx, tenantTx, type Q } from './db';
import { addJob, campaignSettings, compose, deadline, issueBirthdayGifts, notNeeded, permitted, templates, type Kind } from './campaigns';
import { messenger, SendError, stopToken, type Channel, type Messenger } from './messenger';
import { unseal } from './vault';
import { notify } from './orders';

const BATCH = 20, MAX_TRIES = 5, LEASE = `interval '2 minutes'`;
const lock = (q: Q, businessId: string) => q.query('select pg_advisory_xact_lock(hashtextextended($1, 4))', [businessId]);
const className = (e: unknown) => (e as { code?: string })?.code ?? (e as Error)?.name ?? 'Error'; // never the message: it could hold personal details
const backoff = (tries: number) => Math.round(Math.min(30 * 2 ** (tries - 1), 3600) * (0.75 + Math.random() / 2));

export async function incident(q: Q, businessId: string, key: string, message: string) {
  await q.query(`insert into incidents(business_id, key, message) values ($1,$2,$3) on conflict (business_id, key) where resolved_at is null do update set times = incidents.times + 1, last_at = now(), message = excluded.message`, [businessId, key, message]);
}
const clear = (q: Q, key: string) => q.query('update incidents set resolved_at = now() where key = $1 and resolved_at is null', [key]);

/* ---------- 01. Events → jobs ---------- */
type Event = { id: string; type: string; subject_id: string; attempts: number };
const handlers: Record<string, (q: Q, businessId: string, e: Event) => Promise<void>> = {
  async 'reward.issued'(q, businessId, e) {
    // Halfway through the reward's life: 7 days into the standard 14.
    const r = (await q.query(`select guest_id, expires_at, issued_at + least(interval '168 hours', (expires_at - issued_at) / 2) as due from rewards where id = $1 and kind = 'welcome'`, [e.subject_id])).rows[0];
    if (r) await addJob(q, businessId, r.guest_id, 'welcome_reminder', e.subject_id, r.due, r.expires_at);
  },
  async 'visit.completed'(q, businessId, e) {
    const v = (await q.query(`select guest_id, completed_at + interval '2 hours' as due, completed_at + interval '20 hours' as until from visits where id = $1 and completed_at is not null`, [e.subject_id])).rows[0];
    if (v) await addJob(q, businessId, v.guest_id, 'feedback', e.subject_id, v.due, v.until);
  },
  async 'welcome.redeemed'(q, businessId, e) {
    // The wallet shows the invitation at once. This reminder is extra.
    const i = (await q.query(`select id, inviter_id, created_at + interval '24 hours' as due, expires_at from invitations where source_reward_id = $1`, [e.subject_id])).rows[0];
    if (i) await addJob(q, businessId, i.inviter_id, 'referral', i.id, i.due, i.expires_at);
  },
};
async function dispatchEvents(businessId: string) {
  for (let i = 0; i < 200; i++) {
    let current: Event | undefined;
    try {
      const more = await tenantTx(businessId, async q => {
        current = (await q.query('select id, type, subject_id, attempts from outbox_events where done_at is null and failed_at is null and next_try <= now() order by occurred_at limit 1 for update skip locked')).rows[0];
        if (!current) return false;
        await handlers[current.type](q, businessId, current);
        await q.query('update outbox_events set done_at = now() where id = $1', [current.id]);
        return true;
      });
      if (!more) return;
    } catch (e) {
      const ev = current; if (!ev) throw e;
      await tenantTx(businessId, async q => {
        const last = ev.attempts + 1 >= MAX_TRIES;
        await q.query(`update outbox_events set attempts = attempts + 1, next_try = now() + make_interval(secs => $2), failed_at = case when $3 then now() end where id = $1`, [ev.id, backoff(ev.attempts + 1), last]);
        if (last) await incident(q, businessId, `event:${ev.type}`, `A reminder could not be prepared (${ev.type}, ${className(e)}).`);
      });
    }
  }
}

/* ---------- 02, 04, 06. Due jobs → messages ---------- */
type Claimed = { jobId: string; deliveryId: string; kind: Kind; channel: Channel; to: string; masked: string; body: string; attempts: number };
async function claim(businessId: string, connected: boolean): Promise<Claimed | 'again' | null> {
  return tenantTx(businessId, async q => {
    await lock(q, businessId);
    // The soonest deadline goes first when a guest can receive only one message.
    const j = (await q.query(`select * from jobs where status = 'waiting' and due_at <= app_now() and next_try <= now() order by expires_at, created_at limit 1 for update skip locked`)).rows[0];
    if (!j) return null;
    const end = async (status: 'skipped' | 'failed', reason: string) => { await q.query('update jobs set status = $2, reason = $3, updated_at = app_now() where id = $1', [j.id, status, reason]); return 'again' as const; };
    const later = async (at: Date, reason: string) => at >= j.expires_at ? end('skipped', reason === 'quiet_hours' ? 'no_time_left' : reason)
      : (await q.query('update jobs set due_at = $2, reason = $3, updated_at = app_now() where id = $1', [j.id, at, reason]), 'again' as const);

    const s = await campaignSettings(q, businessId);
    const c = (await q.query(
      `select app_now() as now, app_now() >= $1::timestamptz as stale, l.timezone as tz, b.name,
         case when extract(hour from t.local) < $2::int then (t.local::date + make_interval(hours => $2::int)) at time zone l.timezone
              when extract(hour from t.local) >= $3::int then (t.local::date + 1 + make_interval(hours => $2::int)) at time zone l.timezone end as opens
       from (select * from locations order by name limit 1) l join businesses b on b.id = l.business_id cross join lateral (select app_now() at time zone l.timezone as local) t`, [j.expires_at, s.from_hour, s.to_hour])).rows[0];
    if (c.stale) return end('skipped', j.reason && j.reason !== 'quiet_hours' ? j.reason : 'no_time_left');
    if (!(j.kind === 'welcome_reminder' ? s.welcome_on : j.kind === 'birthday' ? s.birthday_on : j.kind === 'referral' ? s.referral_on : s.feedback_on)) return end('skipped', 'paused');
    const why = await notNeeded(q, j as { kind: Kind; subject_id: string; guest_id: string });
    if (why) return end('skipped', why);

    const allowed = await permitted(q, j.guest_id), channel = (j.channel ?? allowed[0]) as Channel | undefined;
    if (!channel) return end('skipped', 'no_permission');
    if (!allowed.includes(channel)) return end('skipped', 'opted_out');
    if (c.opens) return later(c.opens, 'quiet_hours');
    if (!connected) return later(new Date(c.now.getTime() + 3600_000), 'not_connected');

    const g = (await q.query(`select g.first_name as name, g.lang, v.value_enc, v.masked from guests g join verified_contacts v on v.guest_id = g.id and v.kind = $2 where g.id = $1 order by v.verified_at desc limit 1`, [j.guest_id, channel === 'whatsapp' ? 'phone' : 'email'])).rows[0];
    const all = (await templates(q)).filter(t => t.kind === j.kind && t.approved), t = all.find(x => x.lang === g.lang) ?? all.find(x => x.lang === 'en');
    if (!t) return later(new Date(c.now.getTime() + 3600_000), 'wording_not_approved');

    // Messages from after a reset demo date are ignored.
    const recent = (await q.query(`select sent_at from deliveries where guest_id = $1 and job_id <> $2 and status <> 'failed' and sent_at > app_now() - interval '7 days' and sent_at <= app_now() order by sent_at desc`, [j.guest_id, j.id])).rows.map(r => (r.sent_at as Date).getTime());
    const gap = recent[0] ? recent[0] + s.gap_hours * 3600_000 : 0, week = recent.length >= s.per_week ? recent[s.per_week - 1] + 7 * 86400_000 : 0;
    if (Math.max(gap, week) > c.now.getTime()) return later(new Date(Math.max(gap, week) + 1000), 'too_many_messages');

    const cost = channel === 'whatsapp' ? s.whatsapp_cost_minor : s.email_cost_minor;
    const spent = (await q.query(`select coalesce(sum(cost_minor), 0) as n from deliveries where job_id <> $1 and status <> 'failed' and date_trunc('month', sent_at at time zone $2) = date_trunc('month', app_now() at time zone $2)`, [j.id, c.tz])).rows[0].n;
    if (spent + cost > s.month_cap_minor) return later(new Date(c.now.getTime() + 86400_000), 'cost_limit');

    const base = process.env.BASE_URL ?? 'http://localhost:3000';
    const body = compose(t, {
      business: c.name, name: g.name, expiry: deadline(j.expires_at, t.lang, c.tz, j.kind), channel,
      link: j.kind === 'feedback' ? `${base}/table#orders` : `${base}/wallet/${businessId}`, stopLink: `${base}/stop/${stopToken(businessId, j.guest_id, channel)}`,
    });
    // Recorded before sending, so a crash can never lead to a second message.
    const d = (await q.query(
      `insert into deliveries(business_id, job_id, guest_id, channel, masked, status, cost_minor, lease_until) values ($1,$2,$3,$4,$5,'sending',$6, now() + ${LEASE})
       on conflict (job_id) do update set status = 'sending', lease_until = now() + ${LEASE}, sent_at = app_now(), checks = 0 returning id`, [businessId, j.id, j.guest_id, channel, g.masked, cost])).rows[0];
    await q.query(`update jobs set status = 'sending', reason = '', channel = $2, attempts = attempts + 1, updated_at = app_now() where id = $1`, [j.id, channel]);
    return { jobId: j.id, deliveryId: d.id, kind: j.kind, channel, to: unseal(g.value_enc), masked: g.masked, body, attempts: j.attempts + 1 };
  });
}
async function markSent(q: Q, jobId: string, deliveryId: string, providerId: string) {
  await q.query(`update deliveries set status = case when status in ('sending','unknown') then 'sent' else status end, provider_id = $2 where id = $1`, [deliveryId, providerId]);
  await q.query(`update jobs set status = 'sent', reason = '', updated_at = app_now() where id = $1 and status = 'sending'`, [jobId]);
}
async function sendDue(businessId: string, m: Messenger | null) {
  for (let i = 0, looked = 0; i < BATCH && looked < 500; looked++) {
    const c = await claim(businessId, !!m);
    if (!c) return;
    if (c === 'again') continue;
    i++;
    let providerId = '', err: SendError | null = null;
    try { providerId = await m!.send({ deliveryId: c.deliveryId, businessId, channel: c.channel, kind: c.kind, to: c.to, masked: c.masked, body: c.body }); }
    // An unexpected break may have happened after the provider took the message, so it is treated as unknown.
    catch (e) { err = e instanceof SendError ? e : new SendError('unknown', className(e)); }
    await tenantTx(businessId, async q => {
      if (!err) { await markSent(q, c.jobId, c.deliveryId, providerId); return; }
      if (err.type === 'unknown') { await q.query(`update deliveries set status = 'unknown', lease_until = now() + interval '30 seconds' where id = $1 and status = 'sending'`, [c.deliveryId]); return; }
      await q.query(`update deliveries set status = 'failed' where id = $1`, [c.deliveryId]);
      const again = err.type === 'retry' && c.attempts < MAX_TRIES;
      await q.query(`update jobs set status = $2, reason = $3, next_try = now() + make_interval(secs => $4), updated_at = app_now() where id = $1`,
        [c.jobId, again ? 'waiting' : err.type === 'declined' ? 'skipped' : 'failed', again ? 'trying_again' : err.type === 'declined' ? 'provider_declined' : 'provider_failed', Math.max(err.retryAfterSec ?? 0, backoff(c.attempts))]);
      if (!again && err.type !== 'declined') await incident(q, businessId, `send:${c.channel}`, `${c.channel === 'whatsapp' ? 'A WhatsApp message' : 'An email'} could not be sent. Open the list below to try again.`);
    });
  }
}

/* ---------- 07. Recovery ---------- */
async function reconcile(businessId: string, m: Messenger | null) {
  const stuck = await tenantTx(businessId, async q => (await q.query(`select id, job_id from deliveries where status in ('sending','unknown') and lease_until <= now() and checks < 3 order by lease_until limit ${BATCH}`)).rows);
  for (const d of stuck) {
    if (!m) break;
    // Ask the provider first. A message that may have arrived is never sent again by itself.
    const found = await m.find(businessId, d.id).catch(() => null);
    await tenantTx(businessId, async q => {
      const now = (await q.query(`select checks from deliveries where id = $1 and status in ('sending','unknown') and lease_until <= now() for update`, [d.id])).rows[0];
      if (!now) return;
      if (found === 'missing') {
        await q.query(`update deliveries set status = 'failed' where id = $1`, [d.id]);
        const j = (await q.query(`update jobs set status = case when attempts < ${MAX_TRIES} then 'waiting' else 'failed' end, reason = case when attempts < ${MAX_TRIES} then 'trying_again' else 'provider_failed' end, next_try = now(), updated_at = app_now() where id = $1 and status = 'sending' returning status`, [d.job_id])).rows[0];
        if (j?.status === 'failed') await incident(q, businessId, 'send:lost', 'A message could not be sent after several tries. Open the list below to try again.');
      } else if (found) await markSent(q, d.job_id, d.id, found);
      else {
        await q.query(`update deliveries set status = 'unknown', checks = checks + 1, lease_until = now() + interval '5 minutes' where id = $1`, [d.id]);
        if (now.checks + 1 >= 3) await incident(q, businessId, `unknown:${d.id}`, 'We cannot tell if a message arrived. Please check, then choose what to do in the list below.');
      }
    });
  }
  await tenantTx(businessId, async q => {
    const late = (await q.query(`select count(*) as n from orders where status = 'submitted' and created_at < now() - interval '10 minutes' and created_at > now() - interval '1 day'`)).rows[0].n;
    if (late) { if (!(await q.query(`select 1 from incidents where key = 'orders_waiting' and resolved_at is null`)).rowCount) { await incident(q, businessId, 'orders_waiting', 'An order has waited more than 10 minutes. Please check the kitchen screen.'); await notify(q, businessId); } }
    else await clear(q, 'orders_waiting');
    // A reward set aside for six hours without being on a bill goes back to the guest.
    const freed = await q.query(`update benefit_holds set status = 'released', line_id = null where status = 'held' and amount_minor = 0 and created_at < now() - interval '6 hours' returning id`);
    if (freed.rowCount) await notify(q, businessId);
  });
}

/* ---------- Running ---------- */
export async function tick(businessId: string, m: Messenger | null = messenger()) {
  await dispatchEvents(businessId);
  await tenantTx(businessId, async q => { await lock(q, businessId); await issueBirthdayGifts(q, businessId); });
  await sendDue(businessId, m);
  await reconcile(businessId, m);
}
/** One pass over every restaurant. Each gets a limited batch, and a problem in one never stops the others. */
export async function runOnce(m: Messenger | null = messenger()) {
  const list = await adminTx(async q => {
    await q.query('insert into worker_heartbeat(id, at) values (1, now()) on conflict (id) do update set at = now()');
    return (await q.query(`select id from businesses where service_open(businesses) order by random()`)).rows as { id: string }[];
  });
  for (const b of list) {
    try { await tick(b.id, m); await tenantTx(b.id, q => clear(q, 'worker')); }
    catch (e) {
      console.error('worker:', className(e));
      await tenantTx(b.id, q => incident(q, b.id, 'worker', `Reminders hit a problem (${className(e)}). They will be tried again.`)).catch(() => {});
    }
  }
}
export function startWorker(seconds = 15) {
  let on = true, timer: NodeJS.Timeout | undefined, busy: Promise<void> = Promise.resolve();
  const loop = () => { busy = runOnce().catch(e => console.error('worker:', className(e))).then(() => { if (on) timer = setTimeout(loop, seconds * 1000); }); };
  loop();
  return async () => { on = false; clearTimeout(timer); await busy; };
}

/** Moves the demo date. It stops twice a day on the way, so reminders go out on the day they would really be sent. */
export async function moveDemoClock(businessId: string, days: number) {
  const { now, stops } = await tenantTx(businessId, async q => (await q.query(
    `select clock_offset_min as now, (select array_agg(m order by m) from (
       select ceil(extract(epoch from (((app_today() + d) + make_interval(hours => h, mins => 5)) at time zone timezone) - now()) / 60)::int as m from generate_series(0, $1::int) d, unnest(array[10, 15]) h) x
       where m > clock_offset_min and m < clock_offset_min + $1 * 1440) as stops from locations order by name limit 1`, [days])).rows[0]);
  for (const at of [...(stops ?? []), now + days * 1440]) {
    await tenantTx(businessId, q => q.query('update locations set clock_offset_min = $1', [at]));
    await tick(businessId);
  }
}
