import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createHmac, randomUUID } from 'node:crypto';
import { adminTx, closeDb, tenantTx } from '../src/server/db';
import { loadMenu, type Menu } from '../src/server/menu';
import { moveOrder, placeOrder, type Actor } from '../src/server/orders';
import { closeSeating, getBill, settleCheck, splitBill } from '../src/server/bills';
import { claimWelcome, confirmVerification, getWallet, holdBenefit, setConsent, startVerification, type Profile } from '../src/server/loyalty';
import { birthdaysOpen, campaignSettings, checkBody, deadline, isStop, optOut, receive } from '../src/server/campaigns';
import { messenger, readStopToken, SendError, stopToken, type Messenger, type Outgoing } from '../src/server/messenger';
import { moveDemoClock, runOnce, tick } from '../src/server/worker';
import { dispatch } from '../src/server/routes';

// Every test has its own restaurant, so counts, cost limits and the date never mix.
let B = '', boss: Actor, menu: Menu, phone = 5000000;
const tx = <T>(fn: Parameters<typeof tenantTx<T>>[1]) => tenantTx(B, fn);
const code = (p: Promise<unknown>) => p.then(() => 'OK', e => e.code ?? e.message);
const all = <R = any>(sql: string, p: unknown[] = []) => tx(async q => (await q.query<R>(sql, p)).rows);
const one = async (sql: string, p: unknown[] = []) => (await all(sql, p))[0];
type S = { id: string; businessId: string; seatingId: string };

async function restaurant(tz = 'Asia/Karachi') {
  return adminTx(async q => {
    const id = (await q.query(`insert into businesses(name, status, plan_id) select 'Test ' || gen_random_uuid(), 'active', plan_id from businesses where name = 'Saffron Yard' returning id`)).rows[0].id as string;
    const l = (await q.query(`insert into locations(business_id, name, timezone) values ($1, 'Main', $2) returning id`, [id, tz])).rows[0].id;
    for (const p of ['cash', 'card', 'wallet', 'bank']) await q.query(`insert into tax_rates(business_id, location_id, payment_type, rate_bp, effective_from) values ($1,$2,$3,800,'2026-07-01')`, [id, l, p]);
    for (let i = 0; i < 12; i++) await q.query('insert into tables(business_id, location_id, label, token) values ($1,$2,$3,$4)', [id, l, `T${i}`, randomUUID()]);
    for (const [cat, kind, dish, price, tags] of [['Starters', 'starter', 'Samosa', 30000, []], ['Mains', 'main', 'Nihari', 90000, []], ['Sweets', 'other', 'Kheer', 32000, ['dessert']], ['Drinks', 'other', 'Lassi', 20000, []]] as const) {
      const c = (await q.query('insert into categories(business_id, location_id, name, kind) values ($1,$2,$3,$4) returning id', [id, l, cat, kind])).rows[0].id;
      await q.query('insert into dishes(business_id, category_id, name, price_minor, tags) values ($1,$2,$3,$4,$5)', [id, c, dish, price, tags]);
    }
    const u = (await q.query(`insert into users(business_id, name, role) values ($1, 'Boss', 'manager') returning id, name, role, business_id as "businessId"`, [id])).rows[0];
    return { id, u };
  });
}
async function open(tz?: string) { const r = await restaurant(tz); B = r.id; boss = r.u; menu = await tx(q => loadMenu(q, 'en')); }
/** Sets the restaurant's local date and time. */
const at = (local: string) => tx(q => q.query(`update locations set clock_offset_min = ceil(extract(epoch from ($1::timestamp at time zone timezone) - now()) / 60)`, [local]));
beforeEach(async () => { await open(); await at('2027-03-01 13:00'); });
afterAll(async () => { await adminTx(q => q.query(`update businesses set status = 'suspended' where name like 'Test %'`)); await closeDb(); });

let table = 0;
async function sit(guest: string | null = null): Promise<S> {
  return tx(async q => {
    const t = (await q.query('select id from tables where label = $1', [`T${table++ % 12}`])).rows[0].id;
    const seatingId = (await q.query('insert into seatings(business_id, table_id) values ($1,$2) returning id', [B, t])).rows[0].id as string;
    return { businessId: B, seatingId, id: (await q.query(`insert into guest_sessions(business_id, seating_id, token_hash, label, expires_at, guest_id) values ($1,$2,$3,'Guest 1', now() + interval '1 day', $4) returning id`, [B, seatingId, randomUUID(), guest])).rows[0].id };
  });
}
async function signUp(s: S, o: Partial<Profile> & { contact?: string; email?: boolean; via?: 'phone' | 'email' } = {}) {
  const kind = o.via ?? 'phone', v = await tx(q => startVerification(q, s, kind, o.contact ?? (kind === 'phone' ? `0300${phone++}` : `g${phone++}@mail.test`)));
  const c = /^\d{6}/.exec((await one(`select body from mock_messages where kind = 'verification' order by id desc limit 1`)).body)![0];
  const r = await tx(q => confirmVerification(q, s, v.id, c, { firstName: 'Mary', birthday: null, whatsapp: kind === 'phone', email: kind === 'email', ...o }, null));
  if (!r.ok) throw r.error;
  return r.guestId;
}
async function eat(s: S, names: string[]) {
  const lines = names.map(n => { const d = menu.dishes.find(x => x.nameEn === n)!; return { dishId: d.id, qty: 1, optionIds: [], price: d.price }; });
  const o = await tx(q => placeOrder(q, s, { key: randomUUID(), lines: lines.map(({ price: _, ...l }) => l), note: '', allergyNote: '', expectedSubtotal: lines.reduce((a, l) => a + l.price, 0) }));
  for (const to of ['accepted', 'preparing', 'ready', 'served']) await tx(q => moveOrder(q, boss, o.id, to));
}
async function pay(s: S, guestId: string | null) {
  const c = (await tx(q => splitBill(q, boss, s.seatingId, { mode: 'single' }))).checks.find(x => x.status === 'open')!;
  await tx(q => settleCheck(q, boss, c.id, { paymentType: 'card', tip: 0, posInvoice: '', posTotal: null, expectedTotal: c.options.card.total, guestId }));
  await tx(q => closeSeating(q, boss, s.seatingId, ''));
}
/** Claims the free starter at 1pm on March 1 and pays. Feedback requests are off unless a test needs them. */
async function regular(o: Parameters<typeof signUp>[1] = {}, feedback = false) {
  await tx(async q => { await campaignSettings(q, B); await q.query('update campaign_settings set feedback_on = $1', [feedback]); });
  const s = await sit(), g = await signUp(s, o);
  await tx(q => claimWelcome(q, B, g, s.seatingId));
  await eat(s, ['Nihari']); await pay(s, g);
  return { g, s };
}
async function visit(g: string, names = ['Nihari']) { const s = await sit(g); await eat(s, names); await pay(s, g); return s; }
const inbox = (kind?: string) => all(`select kind, channel, body from mock_messages where kind <> 'verification' and ($1::text is null or kind = $1) order by id`, [kind ?? null]);
const job = (kind: string) => one('select * from jobs where kind = $1 order by created_at limit 1', [kind]);
const rush = () => tx(q => q.query(`update jobs set next_try = now() - interval '1 second'`)); // skips the real-time wait before a retry
const expireLease = () => tx(q => q.query(`update deliveries set lease_until = now() - interval '1 second'`));
const DUE = '2027-03-08 13:02';
/** A provider that misbehaves on request and then works. */
function fake(...problems: (SendError | Error)[]) {
  const sent: Outgoing[] = [], m: Messenger = { async send(x) { const p = problems.shift(); if (p) throw p; sent.push(x); return `p-${x.deliveryId}`; }, find: async () => null };
  return { m, sent };
}

describe('welcome reminder', () => {
  it('is sent once, seven days after claiming, with the true deadline', async () => {
    await regular();
    await at('2027-03-08 12:30'); await tick(B);
    expect(await inbox()).toEqual([]);
    await at(DUE); await tick(B); await tick(B);
    const got = await inbox();
    expect(got).toHaveLength(1);
    expect(got[0].body).toMatch(/Mary, your free starter/);
    expect(got[0].body).toMatch(/Monday,? 15 March at 1:0\d ?pm|Monday 15 March at 13:0\d/);
    expect(got[0].body).toContain('Reply STOP');
    expect(got[0].body).toContain(`/wallet/${B}`);
  });
  it('is sent once when many workers run together', async () => {
    for (let i = 0; i < 4; i++) await regular();
    await at(DUE);
    await Promise.all(Array.from({ length: 6 }, () => tick(B)));
    expect(await inbox()).toHaveLength(4);
    expect((await all('select id from outbox_events where done_at is null')).length).toBe(0);
  });
  it('is cancelled when the guest came back early, even without using the reward', async () => {
    const { g } = await regular();
    await at('2027-03-05 13:00'); await visit(g);
    await at(DUE); await tick(B);
    expect(await inbox()).toEqual([]);
    expect((await job('welcome_reminder')).reason).toBe('already_returned');
  });
  it('is not sent when the first bill was never paid, or the reward is in use', async () => {
    const s = await sit(), g = await signUp(s);
    await tx(q => claimWelcome(q, B, g, s.seatingId));
    const { g: g2 } = await regular();
    await at(DUE);
    const s2 = await sit(g2), w = await tx(q => getWallet(q, B, g2, s2.seatingId));
    await tx(q => holdBenefit(q, B, g2, s2.seatingId, { rewardId: w.reward!.id }));
    await tick(B);
    expect(await inbox()).toEqual([]);
    expect((await all(`select reason from jobs where kind = 'welcome_reminder' order by reason`)).map(x => x.reason)).toEqual(['already_used', 'first_visit_unpaid']);
  });
  it('after seven days of downtime, goes out only if time remains and states the real deadline', async () => {
    await regular();
    await at('2027-03-14 12:00'); await tick(B);
    expect((await inbox())[0].body).toContain('15 March');
    await open(); await at('2027-03-01 13:00'); await regular();
    await at('2027-03-15 12:30'); await tick(B);
    expect(await inbox()).toEqual([]);
    expect((await job('welcome_reminder')).reason).toBe('no_time_left');
  });
  it('waits for allowed hours', async () => {
    await at('2027-03-01 21:00'); await regular();
    await at('2027-03-08 21:05'); await tick(B);
    expect(await inbox()).toEqual([]);
    expect((await job('welcome_reminder')).reason).toBe('quiet_hours');
    await at('2027-03-09 09:58'); await tick(B); expect(await inbox()).toEqual([]);
    await at('2027-03-09 10:01'); await tick(B); expect(await inbox()).toHaveLength(1);
  });
});

describe('permission', () => {
  it('needs consent, and stopping before dispatch keeps the reward', async () => {
    await regular({ whatsapp: false });
    const { g } = await regular();
    await at('2027-03-07 13:00'); await tick(B);
    await tx(q => setConsent(q, B, g, { whatsapp: false, email: false }));
    expect((await one(`select status, reason from jobs where guest_id = $1 and kind = 'welcome_reminder'`, [g]))).toEqual({ status: 'skipped', reason: 'opted_out' });
    await at(DUE); await tick(B);
    expect(await inbox()).toEqual([]);
    expect((await tx(q => getWallet(q, B, g, null))).reward!.status).toBe('active');
  });
  it('a STOP reply works once per callback and never moves offers to email', async () => {
    const { g } = await regular({ contact: '03001112223' });
    await tx(q => q.query(`insert into verified_contacts(business_id, guest_id, kind, lookup, value_enc, masked) select business_id, guest_id, 'email', 'x' || guest_id, value_enc, 'm' from verified_contacts where guest_id = $1`, [g]));
    await tx(q => setConsent(q, B, g, { whatsapp: true, email: true }));
    await tick(B);
    const stop = { id: 'cb1', type: 'message' as const, channel: 'whatsapp' as const, from: '923001112223', text: ' Stop. ' };
    expect(await tx(q => receive(q, B, stop))).toEqual({ stopped: true });
    expect(await tx(q => receive(q, B, stop))).toEqual({ repeated: true });
    await at(DUE); await tick(B);
    expect(await inbox()).toEqual([]);
    expect((await all('select channel, granted from consent_events where guest_id = $1 order by id desc limit 1', [g]))[0]).toEqual({ channel: 'whatsapp', granted: false });
  });
  it('understands STOP in English, Roman Urdu and Urdu, and leaves ordinary messages alone', () => {
    for (const t of ['STOP', 'stop!', 'Stop sending me this', 'UNSUBSCRIBE', 'band karo', 'بند کریں', 'بند کرو۔', 'مت بھیجیں']) expect(isStop(t), t).toBe(true);
    for (const t of ['What time do you open?', 'Is the restaurant band today', 'thanks', 'آپ کب کھلتے ہیں؟', 'stopped by yesterday, great food']) expect(isStop(t), t).toBe(false);
  });
  it('a late delivery report moves forward only and never undoes an opt-out', async () => {
    const { g } = await regular();
    await at(DUE); await tick(B);
    const d = await one('select provider_id from deliveries');
    const report = (id: string, status: 'sent' | 'delivered' | 'read' | 'failed') => tx(q => receive(q, B, { id, type: 'status', providerId: d.provider_id, status }));
    await report('a', 'read'); await tx(q => optOut(q, B, g, 'whatsapp', 'test'));
    await report('b', 'delivered'); await report('c', 'failed');
    expect((await one('select status from deliveries')).status).toBe('read');
    expect((await tx(q => getWallet(q, B, g, null))).consent.whatsapp).toBe(false);
  });
  it('the email link stops only that guest, and a changed link is refused', async () => {
    await tx(q => q.query('insert into loyalty_settings(business_id, email_claims) values ($1, true)', [B]));
    const { g } = await regular({ via: 'email' });
    const t = stopToken(B, g, 'email');
    expect(readStopToken(t)).toEqual({ businessId: B, guestId: g, channel: 'email' });
    expect(readStopToken(t.replace('~email~', '~whatsapp~'))).toBeNull();
    expect(readStopToken('x')).toBeNull();
    await at(DUE); await tick(B);
    const m = (await inbox())[0];
    expect(m.channel).toBe('email'); expect(m.body).toContain(`/stop/${t}`);
    const call = (token: string) => dispatch(new Request('http://localhost/api/unsubscribe', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token }) }), ['unsubscribe']);
    expect((await call(`${t}0`)).status).toBe(404);
    expect((await call(t)).status).toBe(200);
    expect((await tx(q => getWallet(q, B, g, null))).consent.email).toBe(false);
  });
});

describe('birthday gift', () => {
  const july = { birthday: { month: 7, day: 20 } };
  it('gives one gift and one message seven days before at 10am, and leaves the welcome reward alone', async () => {
    const { g } = await regular(july);
    await at('2027-03-10 13:00');
    const s = await sit(g), w = await tx(q => getWallet(q, B, g, s.seatingId));
    await tx(q => holdBenefit(q, B, g, s.seatingId, { rewardId: w.reward!.id }));
    await eat(s, ['Nihari', 'Samosa']); await pay(s, g);
    await at('2027-07-13 09:55'); await tick(B);
    expect(await all(`select 1 from rewards where kind = 'birthday'`)).toEqual([]);
    await at('2027-07-13 10:01'); await Promise.all([tick(B), tick(B), tick(B)]); await tick(B);
    expect(await all(`select occurrence from rewards where kind = 'birthday'`)).toEqual([{ occurrence: 2027 }]);
    const m = await inbox('birthday');
    expect(m).toHaveLength(1); expect(m[0].body).toMatch(/until the end of Tuesday,? 20 July/);
    const after = await tx(q => getWallet(q, B, g, null));
    expect(after.reward!.status).toBe('redeemed'); expect(after.birthdayGift).toMatchObject({ later: true, cap: 50000 });
    await at('2028-07-13 10:01'); await tick(B);
    expect((await all(`select occurrence from rewards where kind = 'birthday' order by 1`)).map(r => r.occurrence)).toEqual([2027, 2028]);
  });
  it('takes one dessert off a bill with a main, until the birthday ends, with no bonus points', async () => {
    const { g } = await regular(july);
    await at('2027-07-20 13:00'); await tick(B);
    const gift = (await tx(q => getWallet(q, B, g, null))).birthdayGift!;
    const s = await sit(g);
    await tx(q => holdBenefit(q, B, g, s.seatingId, { rewardId: gift.id }));
    await eat(s, ['Kheer', 'Samosa', 'Lassi']);
    expect((await tx(q => getBill(q, s.seatingId))).benefits[0]).toMatchObject({ label: 'Birthday dessert', amount: 0 });
    await eat(s, ['Nihari']);
    expect((await tx(q => getBill(q, s.seatingId))).benefits[0]).toMatchObject({ amount: 32000, on: 'Kheer' });
    await pay(s, g);
    expect((await one(`select status from rewards where kind = 'birthday'`)).status).toBe('redeemed');
    expect((await tx(q => getWallet(q, B, g, null))).points.total).toBe(20);
    expect(await all(`select 1 from outbox_events where type = 'welcome.redeemed'`)).toEqual([]);
  });
  it('cannot be used after the birthday', async () => {
    const { g } = await regular(july);
    await at('2027-07-20 12:00'); await tick(B);
    const gift = (await tx(q => getWallet(q, B, g, null))).birthdayGift!;
    await at('2027-07-21 00:01');
    const s = await sit(g);
    expect(await code(tx(q => holdBenefit(q, B, g, s.seatingId, { rewardId: gift.id })))).toBe('REWARD_EXPIRED');
    expect((await tx(q => getWallet(q, B, g, null))).birthdayGift).toBeNull();
  });
  it('is given at once to someone who joins that week, but not on the day itself or after', async () => {
    const { g } = await regular({ birthday: { month: 3, day: 4 } });
    await regular({ birthday: { month: 3, day: 1 } }); await regular({ birthday: { month: 2, day: 27 } });
    await tick(B);
    expect((await all(`select guest_id from rewards where kind = 'birthday'`)).map(r => r.guest_id)).toEqual([g]);
    const s = await sit(g), gift = (await tx(q => getWallet(q, B, g, s.seatingId))).birthdayGift!;
    expect(gift.later).toBe(false);
    expect(await code(tx(q => holdBenefit(q, B, g, s.seatingId, { rewardId: gift.id })))).toBe('NOT_YET');
  });
  it('handles leap days, the new year and downtime', () => {
    const days = (d: string, h = 12) => birthdaysOpen(d, h);
    expect(days('2027-02-21')).toContainEqual({ month: 2, day: 29, date: '2027-02-28' });
    expect(days('2028-02-22')).toContainEqual({ month: 2, day: 29, date: '2028-02-29' });
    expect(days('2028-02-21').some(x => x.day === 29)).toBe(false);
    expect(days('2026-12-28')).toContainEqual({ month: 1, day: 3, date: '2027-01-03' });
    expect(days('2027-07-13', 9).some(x => x.day === 20)).toBe(false);
    expect(days('2027-07-20', 0)).toContainEqual({ month: 7, day: 20, date: '2027-07-20' });
  });
  it('uses the year of the birthday, not of the gift', async () => {
    await regular({ birthday: { month: 1, day: 3 } });
    await at('2027-12-28 11:00'); await tick(B); await at('2028-01-01 11:00'); await tick(B);
    expect(await all(`select occurrence from rewards where kind = 'birthday'`)).toEqual([{ occurrence: 2028 }]);
  });
  it('ends at local midnight across a clock change', async () => {
    await open('America/New_York'); await at('2027-03-01 13:00');
    await regular({ birthday: { month: 3, day: 14 } }); // clocks go forward on this day
    await at('2027-03-07 10:05'); await tick(B);
    expect((await one(`select (expires_at at time zone 'America/New_York')::text as t from rewards where kind = 'birthday'`)).t).toBe('2027-03-15 00:00:00');
    expect(deadline(new Date('2027-03-15T04:00:00Z'), 'en', 'America/New_York', 'birthday')).toMatch(/Sunday,? 14 March/);
  });
});

describe('feedback request', () => {
  it('goes out two hours later, once, and not after an answer of any score', async () => {
    const { s } = await regular({}, true);
    const b = await regular({}, true);
    await tx(q => q.query('insert into feedback(business_id, seating_id, guest_session_id, rating) values ($1,$2,$3,1)', [B, b.s.seatingId, b.s.id]));
    await at('2027-03-01 14:50'); await tick(B); expect(await inbox()).toEqual([]);
    await at('2027-03-01 15:05'); await tick(B); await tick(B);
    expect(await inbox('feedback')).toHaveLength(1);
    expect((await all(`select reason from jobs where kind = 'feedback' and status = 'skipped'`))).toEqual([{ reason: 'already_answered' }]);
    expect(s).toBeTruthy();
  });
  it('waits until morning after a late dinner', async () => {
    await at('2027-03-01 21:00'); await regular({}, true);
    await at('2027-03-01 23:10'); await tick(B); expect(await inbox()).toEqual([]);
    await at('2027-03-02 10:01'); await tick(B); expect(await inbox('feedback')).toHaveLength(1);
  });
});

describe('limits', () => {
  it('keeps 48 hours between messages and sends the soonest deadline first', async () => {
    await regular({ birthday: { month: 3, day: 14 } });
    await at(DUE); await tick(B);
    expect((await inbox()).map(m => m.kind)).toEqual(['birthday']); // March 14 ends before March 15 at 1pm
    expect((await job('welcome_reminder')).reason).toBe('too_many_messages');
    await at('2027-03-10 13:10'); await tick(B);
    expect((await inbox()).map(m => m.kind)).toEqual(['birthday', 'welcome_reminder']);
  });
  it('allows two messages in a week', async () => {
    const { g } = await regular();
    await tick(B); await at(DUE);
    await tx(async q => { for (const d of [3, 5]) { const j = (await q.query(`insert into jobs(business_id, guest_id, kind, key, subject_id, status, due_at, expires_at) values ($1,$2,'feedback',$3,gen_random_uuid(),'sent',app_now(),app_now()) returning id`, [B, g, `x${d}`])).rows[0].id; await q.query(`insert into deliveries(business_id, job_id, guest_id, channel, masked, status, cost_minor, lease_until, sent_at) values ($1,$2,$3,'whatsapp','m','sent',0,now(), app_now() - make_interval(days => $4))`, [B, j, g, d]); } });
    await tick(B); expect(await inbox()).toEqual([]);
    await at('2027-03-10 13:10'); await tick(B); expect(await inbox()).toHaveLength(1);
  });
  it('stops at the monthly cost limit', async () => {
    await regular(); await regular();
    await tx(q => q.query('update campaign_settings set month_cap_minor = 1500'));
    await at(DUE); await tick(B);
    expect(await inbox()).toHaveLength(1);
    expect((await one(`select reason from jobs where status = 'waiting'`)).reason).toBe('cost_limit');
  });
  it('sends nothing with unapproved wording, and uses approved Urdu for Urdu guests', async () => {
    await regular({ lang: 'ur' }); await regular();
    await tx(q => q.query(`insert into message_templates values ($1,'welcome_reminder','en','Hello {{name}} {{expiry}}',false), ($1,'welcome_reminder','ur','سلام {{name}} {{expiry}}',true)`, [B]));
    await at(DUE); await tick(B);
    const got = await inbox();
    expect(got).toHaveLength(1); expect(got[0].body).toContain('سلام Mary'); expect(got[0].body).toContain('STOP لکھ کر');
    expect((await one(`select reason from jobs where status = 'waiting'`)).reason).toBe('wording_not_approved');
  });
  it('does not send a paused reminder, and a suspended restaurant sends nothing', async () => {
    await regular(); await at(DUE);
    await adminTx(q => q.query(`update businesses set status = 'suspended' where id = $1`, [B]));
    await runOnce(); expect(await inbox()).toEqual([]);
    await adminTx(q => q.query(`update businesses set status = 'active' where id = $1`, [B]));
    await tx(q => q.query('update campaign_settings set welcome_on = false'));
    await runOnce(); expect(await inbox()).toEqual([]);
    expect((await job('welcome_reminder')).reason).toBe('paused');
  });
  it('wording must keep the deadline and only known blanks', () => {
    const bad = (k: 'birthday' | 'feedback', b: string) => { try { checkBody(k, b); return false; } catch { return true; } };
    expect(bad('birthday', 'Hi {{name}}')).toBe(true); expect(bad('birthday', 'Hi {{phone}} {{expiry}}')).toBe(true); expect(bad('birthday', 'Hi {{name} {{expiry}}')).toBe(true);
    expect(bad('feedback', 'Hi {{name}} {{expiry}}')).toBe(true); expect(bad('birthday', 'Hi {{name}} {{expiry}}')).toBe(false);
  });
});

describe('problems and recovery', () => {
  beforeEach(async () => { await regular(); await at(DUE); });
  it('without a connected provider the message waits and is not lost', async () => {
    await tick(B, null);
    expect(await job('welcome_reminder')).toMatchObject({ status: 'waiting', reason: 'not_connected' });
    await at('2027-03-08 14:10'); await tick(B); expect(await inbox()).toHaveLength(1);
  });
  it('tries again after a short outage, waiting as long as the provider asks', async () => {
    const f = fake(new SendError('retry', 'busy', 900));
    await tick(B, f.m); await tick(B, f.m);
    expect(f.sent).toHaveLength(0);
    expect((await one(`select extract(epoch from next_try - now())::int as s from jobs where kind = 'welcome_reminder'`)).s).toBeGreaterThan(880);
    await rush(); await tick(B, f.m); await tick(B, f.m);
    expect(f.sent).toHaveLength(1);
  });
  it('gives up after five tries and raises one alert', async () => {
    const f = fake(...Array.from({ length: 9 }, () => new SendError('retry', 'down')));
    for (let i = 0; i < 8; i++) { await rush(); await tick(B, f.m); }
    expect(await job('welcome_reminder')).toMatchObject({ status: 'failed', attempts: 5 });
    expect(await all('select times from incidents where resolved_at is null')).toEqual([{ times: 1 }]);
  });
  it('does not repeat a permanent error, and a declined message is a skip without an alert', async () => {
    const f = fake(new SendError('permanent', 'bad number'));
    await tick(B, f.m); await rush(); await tick(B, f.m);
    expect(f.sent).toHaveLength(0); expect((await job('welcome_reminder')).status).toBe('failed');
    await open(); await at('2027-03-01 13:00'); await regular(); await at(DUE);
    await tick(B, fake(new SendError('declined', 'limit')).m);
    expect(await job('welcome_reminder')).toMatchObject({ status: 'skipped', reason: 'provider_declined' });
    expect(await all('select 1 from incidents')).toEqual([]);
  });
  it('after a timeout it asks the provider and never sends twice', async () => {
    const f = fake(new Error('socket closed')); let answer: string | null = null; f.m.find = async () => answer;
    await tick(B, f.m);
    expect((await one('select status from deliveries')).status).toBe('unknown');
    for (let i = 0; i < 4; i++) { await expireLease(); await tick(B, f.m); }
    expect(f.sent).toHaveLength(0);
    expect((await all(`select message from incidents where resolved_at is null`))).toHaveLength(1);
    await tx(q => q.query('update deliveries set checks = 0')); answer = 'p-found'; await expireLease(); await tick(B, f.m);
    expect(f.sent).toHaveLength(0);
    expect(await one('select status, provider_id from deliveries')).toEqual({ status: 'sent', provider_id: 'p-found' });
    expect((await job('welcome_reminder')).status).toBe('sent');
  });
  it('sends again only when the provider never had the message', async () => {
    const f = fake(new Error('socket closed')); f.m.find = async () => 'missing';
    await tick(B, f.m); await expireLease(); await tick(B, f.m); await tick(B, f.m);
    expect(f.sent).toHaveLength(1);
    expect(await all('select status from deliveries')).toEqual([{ status: 'sent' }]);
  });
  it('a crash between recording and sending recovers with one message', async () => {
    const real = messenger()!;
    await tick(B, { ...real, send: async m => { await real.send(m); throw new Error('crash after sending'); } });
    await expireLease(); await tick(B); await tick(B);
    expect(await inbox()).toHaveLength(1); expect((await job('welcome_reminder')).status).toBe('sent');
  });
  it('an opt-out between tries wins', async () => {
    const f = fake(new SendError('retry', 'busy'));
    await tick(B, f.m);
    await tx(async q => optOut(q, B, (await q.query('select id from guests')).rows[0].id, 'whatsapp', 'test'));
    await rush(); await tick(B, f.m);
    expect(f.sent).toHaveLength(0);
  });
  it('one broken restaurant does not stop the others', async () => {
    const good = B; await open(); await at('2027-03-01 13:00'); const bad = B; await regular(); await at(DUE);
    await adminTx(q => q.query('delete from campaign_settings where business_id = $1', [bad]));
    const f = fake(), m: Messenger = { ...f.m, send: x => { if (x.businessId === bad) throw new SendError('permanent', 'x'); return f.m.send(x); } };
    await runOnce(m);
    expect(f.sent.filter(x => x.businessId === good)).toHaveLength(1);
  });
  it('a reward set aside for six hours goes back to the guest', async () => {
    const g = (await one('select id from guests')).id, s = await sit(g), w = await tx(q => getWallet(q, B, g, s.seatingId));
    await tx(q => holdBenefit(q, B, g, s.seatingId, { rewardId: w.reward!.id }));
    await tick(B); expect((await one('select status from benefit_holds')).status).toBe('held');
    await tx(q => q.query(`update benefit_holds set created_at = now() - interval '6 hours 1 minute'`)); await tick(B);
    expect((await one('select status from benefit_holds')).status).toBe('released');
  });
  it('an order nobody answers raises an alert that closes by itself', async () => {
    const s = await sit(), d = menu.dishes.find(x => x.nameEn === 'Nihari')!;
    const o = await tx(q => placeOrder(q, s, { key: randomUUID(), lines: [{ dishId: d.id, qty: 1, optionIds: [] }], note: '', allergyNote: '', expectedSubtotal: d.price }));
    await tx(q => q.query(`update orders set created_at = now() - interval '11 minutes' where id = $1`, [o.id]));
    await tick(B); await tick(B);
    expect(await all(`select times from incidents where key = 'orders_waiting' and resolved_at is null`)).toEqual([{ times: 1 }]);
    await tx(q => moveOrder(q, boss, o.id, 'accepted')); await tick(B);
    expect(await all(`select 1 from incidents where key = 'orders_waiting' and resolved_at is null`)).toEqual([]);
  });
});

describe('events and the demo date', () => {
  it('an event is saved only if its change is saved', async () => {
    const s = await sit(), g = await signUp(s);
    await code(tx(async q => { await claimWelcome(q, B, g, s.seatingId); throw new Error('undo'); }));
    expect(await all('select 1 from outbox_events')).toEqual([]);
    await tx(q => claimWelcome(q, B, g, s.seatingId)); await tx(q => claimWelcome(q, B, g, s.seatingId));
    expect(await all('select type from outbox_events')).toEqual([{ type: 'reward.issued' }]);
  });
  it('one jump of a month sends each message on its own day', async () => {
    await regular({ birthday: { month: 3, day: 25 } });
    await moveDemoClock(B, 30);
    const sent = await all(`select j.kind, (d.sent_at at time zone 'Asia/Karachi')::date as day from deliveries d join jobs j on j.id = d.job_id order by d.sent_at`);
    expect(sent).toEqual([{ kind: 'welcome_reminder', day: '2027-03-08' }, { kind: 'birthday', day: '2027-03-18' }]);
    expect((await one('select app_today() as d')).d).toBe('2027-03-31');
  });
  it('restaurants cannot see each other', async () => {
    await regular(); await at(DUE); await tick(B);
    await open();
    for (const t of ['jobs', 'deliveries', 'outbox_events', 'campaign_settings', 'message_templates', 'provider_callbacks', 'incidents']) expect(await all(`select 1 from ${t}`), t).toEqual([]);
  });
});

describe('provider reports', () => {
  const post = (body: object, o: { secret?: string; age?: number } = {}) => {
    const raw = JSON.stringify(body), t = String(Math.floor(Date.now() / 1000) - (o.age ?? 0));
    return dispatch(new Request('http://localhost/api/webhooks/messages', { method: 'POST', body: raw, headers: { 'content-type': 'application/json', 'x-tableloop-time': t, 'x-tableloop-signature': createHmac('sha256', o.secret ?? 'hook').update(`${t}.${raw}`).digest('hex') } }), ['webhooks', 'messages']).then(r => r.status);
  };
  it('refuses unsigned, forged and old reports, and accepts a good one twice', async () => {
    const { g } = await regular({ contact: '03009998887' });
    const body = { businessId: B, event: { id: 'e1', type: 'message', channel: 'whatsapp', from: '+923009998887', text: 'بند کریں' } };
    delete process.env.WEBHOOK_SECRET; expect(await post(body)).toBe(503);
    process.env.WEBHOOK_SECRET = 'hook';
    expect(await post(body, { secret: 'wrong' })).toBe(401); expect(await post(body, { age: 400 })).toBe(401);
    expect((await tx(q => getWallet(q, B, g, null))).consent.whatsapp).toBe(true);
    expect(await post(body)).toBe(200); expect(await post(body)).toBe(200);
    expect((await tx(q => getWallet(q, B, g, null))).consent.whatsapp).toBe(false);
    delete process.env.WEBHOOK_SECRET;
  });
});
