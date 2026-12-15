// Stage 5: bring a friend, reports, languages, imports, guest data, plans and support access.
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { randomUUID } from 'node:crypto';
import { adminTx, closeDb, tenantTx } from '../src/server/db';
import { loadMenu, type Menu } from '../src/server/menu';
import { moveOrder, placeOrder, type Actor } from '../src/server/orders';
import { closeSeating, getBill, refundCheck, settleCheck, splitBill } from '../src/server/bills';
import { claimWelcome, confirmVerification, getWallet, holdBenefit, releaseHold, startVerification } from '../src/server/loyalty';
import { acceptInvitation, confirmReferral, showInvitation } from '../src/server/referrals';
import { report, billRows } from '../src/server/reports';
import { progress, saveTranslations, screenTexts, translationRows } from '../src/server/translate';
import { importMenu, MENU_COLUMNS } from '../src/server/menu-import';
import { exportGuest, forgetGuest } from '../src/server/guest-data';
import { addSampleHistory } from '../src/server/sample';
import { tick } from '../src/server/worker';
import fs from 'node:fs';
import { dispatch } from '../src/server/routes';
import { openapi, undocumented } from '../src/server/openapi';
import { sha } from '../src/server/crypto';
import { parseCsv, table as csvTable, toCsv } from '../src/lib/csv';
import { monthly, PRICES } from '../src/lib/costs';

const jar = new Map<string, string>();
vi.mock('next/headers', () => ({ cookies: async () => ({ get: (n: string) => (jar.has(n) ? { value: jar.get(n)! } : undefined), set: (n: string, v: string) => void jar.set(n, v), delete: (n: string) => void jar.delete(n) }) }));

let B = '', boss: Actor, menu: Menu, phone = 7000000, seat = 0;
const tx = <T>(fn: Parameters<typeof tenantTx<T>>[1]) => tenantTx(B, fn);
const code = (p: Promise<unknown>) => p.then(() => 'OK', e => e.code ?? e.message);
const all = <R = any>(sql: string, p: unknown[] = []) => tx(async q => (await q.query<R>(sql, p)).rows);
const one = async (sql: string, p: unknown[] = []) => (await all(sql, p))[0];
type S = { id: string; businessId: string; seatingId: string };

async function restaurant() {
  return adminTx(async q => {
    const id = (await q.query(`insert into businesses(name, status, plan_id) values ('Test ' || gen_random_uuid(), 'active', 'starter') returning id`)).rows[0].id as string;
    const l = (await q.query(`insert into locations(business_id, name) values ($1, 'Main') returning id`, [id])).rows[0].id;
    for (const p of ['cash', 'card', 'wallet', 'bank']) await q.query(`insert into tax_rates(business_id, location_id, payment_type, rate_bp, effective_from) values ($1,$2,$3,800,'2026-07-01')`, [id, l, p]);
    for (let i = 0; i < 12; i++) await q.query('insert into tables(business_id, location_id, label, token) values ($1,$2,$3,$4)', [id, l, `T${i}`, randomUUID()]);
    for (const [cat, kind, dish, price] of [['Starters', 'starter', 'Samosa', 30000], ['Mains', 'main', 'Nihari', 90000], ['Drinks', 'other', 'Lassi', 20000]] as const) {
      const c = (await q.query('insert into categories(business_id, location_id, name, kind) values ($1,$2,$3,$4) returning id', [id, l, cat, kind])).rows[0].id;
      await q.query('insert into dishes(business_id, category_id, name, price_minor) values ($1,$2,$3,$4)', [id, c, dish, price]);
    }
    return (await q.query(`insert into users(business_id, name, role) values ($1, 'Boss', 'owner') returning id, name, role, business_id as "businessId"`, [id])).rows[0] as Actor;
  });
}
const at = (local: string) => tx(q => q.query(`update locations set clock_offset_min = ceil(extract(epoch from ($1::timestamp at time zone timezone) - now()) / 60)`, [local]));
beforeEach(async () => { jar.clear(); boss = await restaurant(); B = boss.businessId; menu = await tx(q => loadMenu(q, 'en')); await at('2027-06-01 13:00'); });
afterAll(async () => { await adminTx(q => q.query(`update businesses set status = 'suspended' where name like 'Test %'`)); await closeDb(); });

async function sit(guest: string | null = null): Promise<S> {
  const t = (await one('select id from tables where label = $1', [`T${seat++ % 12}`])).id;
  return join((await one('insert into seatings(business_id, table_id) values ($1,$2) returning id', [B, t])).id, guest);
}
const join = async (seatingId: string, guest: string | null): Promise<S> =>
  ({ businessId: B, seatingId, id: (await one(`insert into guest_sessions(business_id, seating_id, token_hash, label, expires_at, guest_id) values ($1,$2,$3,$5, now() + interval '1 day', $4) returning id`, [B, seatingId, randomUUID(), guest, `Guest ${++seat}`])).id });
async function signUp(s: S, firstName = 'Mary', via: 'phone' | 'email' = 'phone') {
  const v = await tx(q => startVerification(q, s, via, via === 'phone' ? `0300${phone++}` : `g${phone++}@mail.test`));
  const c = /^\d{6}/.exec((await one(`select body from mock_messages where kind = 'verification' order by id desc limit 1`)).body)![0];
  const r = await tx(q => confirmVerification(q, s, v.id, c, { firstName, birthday: null, whatsapp: true, email: false }, null));
  if (!r.ok) throw r.error;
  return r.guestId;
}
async function eat(s: S, names: string[]) {
  const ds = names.map(n => menu.dishes.find(x => x.nameEn === n)!);
  const o = await tx(q => placeOrder(q, s, { key: randomUUID(), lines: ds.map(d => ({ dishId: d.id, qty: 1, optionIds: [] })), note: '', allergyNote: '', expectedSubtotal: ds.reduce((a, d) => a + d.price, 0) }));
  for (const to of ['accepted', 'preparing', 'ready', 'served']) await tx(q => moveOrder(q, boss, o.id, to));
}
const bill = (s: S) => tx(q => getBill(q, s.seatingId));
const split = (s: S, plan: Parameters<typeof splitBill>[3]) => tx(q => splitBill(q, boss, s.seatingId, plan));
const settle = (c: { id: string; options: { card: { total: number } } }, guestId: string | null) => tx(q => settleCheck(q, boss, c.id, { paymentType: 'card', tip: 0, posInvoice: '', posTotal: null, expectedTotal: c.options.card.total, guestId }));
const shut = (s: S) => tx(q => closeSeating(q, boss, s.seatingId, ''));
async function pay(s: S, guestId: string | null) { const c = (await split(s, { mode: 'single' })).checks.find(x => x.status === 'open')!; await settle(c, guestId); await shut(s); return c.id; }
const points = async (g: string) => (await one('select coalesce(sum(points), 0)::int as n from loyalty_entries where guest_id = $1', [g])).n;
const wallet = (g: string, s?: S) => tx(q => getWallet(q, B, g, s?.seatingId ?? null));

/** Mary claims on June 3 and uses the free starter on June 10, which unlocks one invitation. */
async function mary() {
  await at('2027-06-03 13:00');
  const a = await sit(), g = await signUp(a);
  await tx(q => claimWelcome(q, B, g, a.seatingId)); await eat(a, ['Nihari']); await pay(a, g);
  await at('2027-06-10 13:00');
  const b = await sit(g);
  await tx(async q => holdBenefit(q, B, g, b.seatingId, { rewardId: (await getWallet(q, B, g, b.seatingId)).reward!.id }));
  await eat(b, ['Samosa', 'Nihari']);
  const check = await pay(b, g);
  return { g, check, code: (await wallet(g)).invite!.code };
}
/** Mary and Sam sit together on June 18 and Sam accepts. */
async function together() {
  const m = await mary();
  await at('2027-06-18 13:00');
  const ms = await sit(m.g), ss = await join(ms.seatingId, null), sam = await signUp(ss, 'Sam');
  await tx(q => acceptInvitation(q, B, ss.seatingId, sam, m.code));
  const id = (await bill(ms)).referrals[0].id;
  return { ...m, ms, ss, sam, id, confirm: () => tx(q => confirmReferral(q, boss, ms.seatingId, id)) };
}
const invite = (g: string) => one('select * from invitations where inviter_id = $1', [g]);

describe('bring a friend', () => {
  it('follows the story in the plan: two mains discounted, one new guest, 35 and 10 points', async () => {
    const t = await together();
    await t.confirm();
    await eat(t.ms, ['Nihari']); await eat(t.ss, ['Nihari', 'Lassi']);
    const b = await bill(t.ms);
    expect(b.benefits.map(h => [h.label, h.amount])).toEqual([['Friend offer', 9000], ['Friend offer', 9000]]);
    expect(b.subtotal).toBe(200000 - 18000);
    await pay(t.ms, t.g);
    expect((await invite(t.g)).status).toBe('converted');
    expect([await points(t.g), await points(t.sam)]).toEqual([35, 10]);
    expect((await wallet(t.sam)).reward).toBeNull();
    const next = await sit(t.sam);
    await tx(q => claimWelcome(q, B, t.sam, next.seatingId));
    expect((await wallet(t.sam)).reward).not.toBeNull();
    expect(await one('select count(*) as n from invitations')).toEqual({ n: 1 });
  });
  it('counts only after both bills are paid', async () => {
    const t = await together();
    await t.confirm(); await eat(t.ms, ['Nihari']); await eat(t.ss, ['Nihari']);
    const checks = (await split(t.ms, { mode: 'guest' })).checks;
    expect(checks.map(c => c.subtotal)).toEqual([81000, 81000]);
    await settle(checks[0], t.g);
    expect((await invite(t.g)).status).toBe('accepted');
    await settle(checks[1], t.sam);
    expect((await invite(t.g)).status).toBe('converted');
  });
  it('gives nothing while only one main course is ordered', async () => {
    const t = await together();
    await t.confirm(); await eat(t.ms, ['Nihari', 'Lassi']);
    expect((await bill(t.ms)).benefits.map(h => h.amount)).toEqual([0, 0]);
    await pay(t.ms, t.g);
    expect((await invite(t.g)).status).toBe('accepted');
  });
  it('cannot be used alone, twice, by a returning guest or after it expires', async () => {
    const m = await mary(), s = await sit(m.g), take = (g: string, c = m.code) => code(tx(q => acceptInvitation(q, B, s.seatingId, g, c)));
    expect(await take(m.g)).toBe('OWN_INVITE');
    const old = await sit(), o = await signUp(old, 'Old'); await eat(old, ['Nihari']); await pay(old, o);
    expect(await take(o)).toBe('NOT_NEW');
    const mail = await signUp(await join(s.seatingId, null), 'Mail', 'email');
    expect(await take(mail)).toBe('PHONE_NEEDED');
    const a = await signUp(await join(s.seatingId, null), 'A'), b = await signUp(await join(s.seatingId, null), 'B');
    expect((await Promise.all([take(a), take(b)])).sort()).toEqual(['INVITE_USED', 'OK']);
    expect(await take(a, 'WRONGCODE1')).toBe('WRONG_CODE');
    const n = await mary(); await at('2027-07-11 13:00');
    const late = await signUp(await sit(), 'Late');
    expect(await code(tx(q => acceptInvitation(q, B, s.seatingId, late, n.code)))).toBe('INVITE_EXPIRED');
    expect((await wallet(n.g)).invite!.status).toBe('expired');
  });
  it('is confirmed once when two waiters press at the same time, and never joins another reward', async () => {
    const t = await together();
    expect((await Promise.all([t.confirm(), t.confirm(), t.confirm()].map(code))).sort()).toEqual(['CHANGED', 'CHANGED', 'OK']);
    expect((await all(`select id from benefit_holds where invitation_id is not null and status = 'held'`)).length).toBe(2);
    const u = await together();
    await tx(q => q.query(`insert into loyalty_entries(business_id, guest_id, points, source, source_id) values ($1,$2,500,'adjustment',gen_random_uuid())`, [B, u.g]));
    const item = (await one(`insert into points_catalog_items(business_id, dish_id, points) values ($1,$2,15) returning id`, [B, menu.dishes.find(d => d.nameEn === 'Lassi')!.id])).id;
    await tx(q => holdBenefit(q, B, u.g, u.ms.seatingId, { itemId: item }));
    expect(await code(u.confirm())).toBe('ONE_AT_A_TIME');
  });
  it('is removed for both when one person takes it off the bill', async () => {
    const t = await together();
    await t.confirm(); await eat(t.ms, ['Nihari']); await eat(t.ss, ['Nihari']);
    const h = (await wallet(t.sam, t.ms)).holds[0];
    await tx(q => releaseHold(q, B, h.id, t.sam));
    const b = await bill(t.ms);
    expect([b.benefits.length, b.subtotal, b.referrals.length]).toEqual([0, 180000, 1]);
  });
  it('is undone by a refund, and cannot be used a second time', async () => {
    const t = await together();
    await t.confirm(); await eat(t.ms, ['Nihari']); await eat(t.ss, ['Nihari']);
    const check = await pay(t.ms, t.g);
    await tx(q => refundCheck(q, boss, check, 'Wrong bill'));
    expect((await invite(t.g)).status).toBe('refunded');
    expect([await points(t.g), await points(t.sam)]).toEqual([25, 0]);
    expect((await tx(q => report(q, '2027-06-01', '2027-06-18'))).guests.friends).toBe(0);
  });
  it('is withdrawn when the bill that earned it is refunded', async () => {
    const m = await mary();
    await tx(q => refundCheck(q, boss, m.check, 'Wrong bill'));
    expect((await invite(m.g)).status).toBe('revoked');
  });
  it('shows strangers only the offer, and stays inside its own restaurant', async () => {
    const m = await mary(), seen = await adminTx(q => showInvitation(q, m.code.toLowerCase()));
    expect(Object.keys(seen).sort()).toEqual(['businessId', 'expiresAt', 'from', 'languages', 'percent', 'place', 'timezone', 'usable']);
    const other = await restaurant();
    expect(await tenantTx(other.businessId, async q => (await q.query('select * from invitations')).rowCount)).toBe(0);
  });
  it('reminds a guest who agreed, but not once the invitation is taken', async () => {
    const sent = () => all(`select body from mock_messages where kind = 'referral'`);
    await mary(); await tick(B); await at('2027-06-11 13:05'); await tick(B); await tick(B);
    expect(await sent()).toHaveLength(1);
    expect((await sent())[0].body).toMatch(/bring a friend/);
    const n = await mary(); await tick(B);
    await at('2027-06-11 12:00');
    const s = await sit(n.g), f = await signUp(await join(s.seatingId, null), 'Friend');
    await tx(q => acceptInvitation(q, B, s.seatingId, f, n.code));
    await at('2027-06-11 13:05'); await tick(B);
    expect(await sent()).toHaveLength(1);
  });
});

describe('reports', () => {
  it('match a small set of bills counted by hand', async () => {
    const t = await together();
    await t.confirm(); await eat(t.ms, ['Nihari']); await eat(t.ss, ['Nihari']); await pay(t.ms, t.g);
    const r = await tx(q => report(q, '2027-06-01', '2027-06-30'));
    // June 3: 900. June 10: 900, with a 300 starter free. June 18: two mains at 810.
    expect(r.sales).toMatchObject({ bills: 3, gross: 342000, net: 342000, refunded: 0, discounts: 48000, tax: 27360 });
    expect(r.guests).toMatchObject({ scans: 4, claims: 1, firstVisits: 2, returnVisits: 2, starterUsed: 1, friends: 1 });
    expect(r.daily.filter(d => d.sales).map(d => [d.day, d.sales, d.bills])).toEqual([['2027-06-03', 90000, 1], ['2027-06-10', 90000, 1], ['2027-06-18', 162000, 1]]);
    expect(r.daily).toHaveLength(30);
    expect(r.daily.reduce((a, d) => a + d.sales, 0)).toBe(r.sales.net);
    // Sam's 14 days have not passed yet, so only Mary is in the rate.
    expect(r.rates).toMatchObject({ returnOf: 1, returned: 1, starterOf: 1, starterUsed: 1, friendsOf: 0 });
    await at('2027-07-20 13:00');
    expect((await tx(q => report(q, '2027-06-01', '2027-06-30'))).rates).toMatchObject({ returnOf: 2, returned: 1, friendsOf: 1, friendsPaid: 1 });
  });
  it('put a refund on the day it happened and leave earlier days alone', async () => {
    const s = await sit(); await eat(s, ['Nihari']); const c = await pay(s, null);
    await at('2027-06-02 13:00'); await tx(q => refundCheck(q, boss, c, 'Cold food'));
    const r = await tx(q => report(q, '2027-06-01', '2027-06-02'));
    expect(r.daily.map(d => d.sales)).toEqual([90000, -90000]);
    expect(r.sales).toMatchObject({ gross: 90000, refunded: 90000, net: 0, tax: 0 });
  });
  it('are empty but not broken for a new restaurant, and refuse silly dates', async () => {
    const r = await tx(q => report(q, null, null));
    expect([r.sales.bills, r.rates.returnOf, r.daily.length]).toEqual([0, 0, 30]);
    expect(await code(tx(q => report(q, '2027-06-10', '2027-06-01')))).toBe('INVALID');
  });
  it('agree with the sample month, whose bills add up', async () => {
    const made = await tx(q => addSampleHistory(q, B)), r = await tx(q => report(q, null, null));
    expect(made.bills).toBeGreaterThan(90);
    const raw = await one(`select count(*) as bills, sum(subtotal_minor) as gross from checks where status = 'paid' and (paid_at at time zone 'Asia/Karachi')::date >= app_today() - 29`);
    expect([r.sales.bills, r.sales.gross]).toEqual([raw.bills, raw.gross]);
    const bad = await all(`select c.id from checks c where c.subtotal_minor <> (select coalesce(sum(amount_minor), 0) from check_allocations a where a.check_id = c.id)`);
    expect(bad).toEqual([]);
    expect(r.guests.returnVisits).toBeGreaterThan(0);
    const rows = await tx(q => billRows(q, r.from, r.to));
    expect(Math.round(rows.slice(1).reduce((a, x) => a + Number(x[6]), 0) * 100)).toBe(r.sales.gross);
    expect(await code(tx(q => addSampleHistory(q, B)))).toBe('ALREADY_DONE');
  });
});

describe('spreadsheets', () => {
  it('survive quotes, line breaks, semicolons and Urdu, and never run formulas', () => {
    const rows = [['a', 'b'], ['x "y", z', 'دو\nسطر'], ['=1+1', '-5']];
    expect(toCsv(rows)).toContain(`'=1+1`);
    expect(parseCsv(toCsv(rows))).toEqual(rows);
    expect(parseCsv('a;b\r\n1,5;2\r\n\r\n')).toEqual([['a', 'b'], ['1,5', '2']]);
    expect(csvTable('Category Type,Price\nmain,5')[0]).toEqual({ line: 2, cells: { category_type: 'main', price: '5' } });
  });
  const file = (...rows: string[][]) => toCsv([MENU_COLUMNS, ...rows]);
  const row = (o: Record<string, string>) => MENU_COLUMNS.map(c => o[c] ?? '');
  it('add and update dishes after a preview that changes nothing', async () => {
    const csv = file(row({ category: 'Desserts', category_type: 'other', name: 'Kheer', name_urdu: 'کھیر', price: 'Rs 1,250.50', contains: 'dairy, nuts' }), row({ category: 'Mains', name: 'nihari', price: '950' }), row({ category: 'Drinks', name: 'Lassi', price: '200' }));
    const p = await tx(q => importMenu(q, boss, csv, false));
    expect([p.add, p.update, p.same, p.errors, p.categories]).toEqual([1, 1, 1, 0, ['Desserts']]);
    expect((await all('select id from dishes')).length).toBe(3);
    await tx(q => importMenu(q, boss, csv, true));
    const k = (await tx(q => loadMenu(q, 'ur'))).dishes.find(d => d.nameEn === 'Kheer')!;
    expect([k.name, k.price, k.allergens, k.approved]).toEqual(['کھیر', 125050, ['dairy', 'nuts'], false]);
    expect((await one(`select price_minor as p from dishes where lower(name) = 'nihari'`)).p).toBe(95000);
    const again = await tx(q => importMenu(q, boss, csv, false));
    expect([again.add, again.update, again.same]).toEqual([0, 0, 3]);
  });
  it('save nothing while any row is wrong, and say which row', async () => {
    const csv = file(row({ category: 'Mains', name: 'Good', price: '100' }), row({ category: 'Mains', name: 'Bad', price: 'ten' }), row({ category: 'Mains', name: 'Odd', price: '5', contains: 'wheat' }), row({ category: 'Mains', name: 'good', price: '7' }), row({ category: 'Mains', name: 'Clash', price: '7', contains: 'nuts', free_from: 'nuts' }));
    const p = await tx(q => importMenu(q, boss, csv, false));
    expect(p.rows.filter(r => r.action === 'error').map(r => r.line)).toEqual([3, 4, 5, 6]);
    expect(await code(tx(q => importMenu(q, boss, csv, true)))).toBe('ROWS_WRONG');
    expect((await all('select id from dishes')).length).toBe(3);
  });
});

describe('languages', () => {
  it('show drafts to nobody until they are approved, then fall back line by line', async () => {
    const d = menu.dishes.find(x => x.nameEn === 'Nihari')!, save = (approved: boolean) => tx(q => saveTranslations(q, boss, 'pa', [{ id: d.id, text: 'نہاری', desc: 'سواد' }, { id: 'menu', text: 'مینیو' }], { approved, apply: true }));
    expect((await save(false)).changed).toBe(2);
    expect((await tx(q => loadMenu(q, 'pa'))).dishes.map(x => x.name)).not.toContain('نہاری');
    expect(await tx(q => screenTexts(q, 'pa'))).toEqual({});
    expect(progress(await tx(q => translationRows(q, 'pa')))).toMatchObject({ done: 0, drafts: 2 });
    await save(true);
    const m = await tx(q => loadMenu(q, 'pa'));
    expect(m.dishes.map(x => x.name).sort()).toEqual(['Lassi', 'Samosa', 'نہاری']);
    expect(m.texts).toEqual({ menu: 'مینیو' });
  });
  it('refuse a broken file as a whole', async () => {
    const r = await tx(q => saveTranslations(q, boss, 'pa', [{ id: 'toNext', text: 'missing the blanks', line: 2 }, { id: randomUUID(), text: 'x', line: 3 }, { id: 'menu', text: 'ok', line: 4 }], { approved: true, apply: false }));
    expect(r.errors.map(e => e.line)).toEqual([2, 3]);
    expect(await code(tx(q => saveTranslations(q, boss, 'pa', [{ id: 'toNext', text: 'x' }], { approved: true, apply: true })))).toBe('ROWS_WRONG');
    expect(await code(tx(q => saveTranslations(q, boss, 'en', [], { approved: true, apply: true })))).toBe('INVALID');
  });
});

describe('guest data', () => {
  it('can be downloaded, and deleting leaves the money records without the person', async () => {
    const m = await mary(), before = (await tx(q => report(q, '2027-06-01', '2027-06-30'))).sales;
    const data = await tx(q => exportGuest(q, boss, m.g));
    expect(data.contacts[0].value).toMatch(/^\+923007\d{6}$/);
    expect([data.visits.length, data.firstName]).toEqual([2, 'Mary']);
    await tick(B);
    await tx(q => forgetGuest(q, boss, m.g));
    expect(await code(tx(q => exportGuest(q, boss, m.g)))).toBe('NOT_FOUND');
    expect(await one(`select (select count(*) from verified_contacts) + (select count(*) from mock_messages) + (select count(*) from verification_attempts) as n`)).toEqual({ n: 0 });
    expect(await one('select first_name as n, birth_month as m from guests where id = $1', [m.g])).toEqual({ n: 'Deleted guest', m: null });
    expect((await adminTx(q => q.query('select 1 from wallet_sessions where guest_id = $1', [m.g]))).rowCount).toBe(0);
    expect((await tx(q => report(q, '2027-06-01', '2027-06-30'))).sales).toEqual(before);
    await at('2027-06-11 13:05'); await tick(B);
    expect((await all(`select id from mock_messages`)).length).toBe(0);
  });
  it('is kept while the guest is using a reward at a table', async () => {
    const t = await together(); await t.confirm();
    expect(await code(tx(q => forgetGuest(q, boss, t.sam)))).toBe('IN_USE');
  });
});

describe('operator', () => {
  const call = async (method: string, path: string, body?: object) => {
    const r = await dispatch(new Request(`http://x/api/${path}`, { method, headers: { 'content-type': 'application/json' }, body: method === 'GET' ? undefined : JSON.stringify(body ?? {}) }), path.split('?')[0].split('/'));
    return { status: r.status, body: await r.json() };
  };
  const signIn = async (userId: string) => { const t = randomUUID(); await adminTx(q => q.query(`insert into sessions(token_hash, user_id, expires_at) values ($1,$2, now() + interval '1 hour')`, [sha(t), userId])); jar.set('tl_staff', t); };
  const operator = async () => signIn((await adminTx(q => q.query(`select id from users where role = 'platform'`))).rows[0].id);

  it('may look at a restaurant only with a reason, for a short time, and can change nothing', async () => {
    await operator();
    expect((await call('GET', 'admin')).status).toBe(403);
    expect((await call('POST', `platform/businesses/${B}/support`, { reason: 'x' })).status).toBe(400);
    expect((await call('POST', `platform/businesses/${B}/support`, { reason: 'Owner cannot find the tax setting' })).status).toBe(200);
    const seen = await call('GET', 'admin');
    expect([seen.status, seen.body.menu.business.id, !!seen.body.support]).toEqual([200, B, true]);
    expect((await call('POST', 'admin/categories', { name: 'Hacked' })).body.error.code).toBe('READ_ONLY');
    expect((await call('POST', 'admin/guests/00000000-0000-4000-8000-000000000000/data')).body.error.code).toBe('READ_ONLY');
    expect((await all(`select detail->>'name' as n from audit_log where action = 'support.started'`))[0].n).toContain('tax setting');
    await adminTx(q => q.query(`update support_access set expires_at = now() where business_id = $1`, [B]));
    expect((await call('GET', 'admin')).status).toBe(403);
  });
  it('suspends with days of notice, and a payment opens the restaurant again', async () => {
    await operator();
    const open = async () => (await tx(q => loadMenu(q, 'en'))).location.accepting;
    await call('PATCH', `platform/businesses/${B}`, { status: 'suspended', graceDays: 3 });
    expect(await open()).toBe(true);
    await adminTx(q => q.query('update businesses set order_until = current_date - 2 where id = $1', [B]));
    expect(await open()).toBe(false);
    const before = await adminTx(async q => (await q.query(`select ((now() at time zone 'Asia/Karachi')::date + interval '2 months')::date as d`)).rows[0].d);
    expect((await call('POST', `platform/businesses/${B}/payments`, { amount: 1000000, method: 'bank', months: 2 })).body.paidUntil).toBe(before);
    expect(await open()).toBe(true);
    await signIn(boss.id);
    const a = await call('GET', 'admin');
    expect(a.body.plan).toMatchObject({ status: 'active', paidUntil: before, late: false });
    expect((await call('GET', 'admin/reports')).status).toBe(200);
  });
  it('lets a suspended owner still download records', async () => {
    await adminTx(q => q.query(`update businesses set status = 'suspended' where id = $1`, [B]));
    const s = await sit(); void s; await signIn(boss.id);
    expect((await call('POST', 'admin/reports/bills', { from: '2027-06-01', to: '2027-06-30' })).body.csv).toContain('POS invoice');
  });
  it('cannot move a restaurant to a plan that is too small', async () => {
    await operator();
    await adminTx(async q => { for (let i = 0; i < 5; i++) await q.query(`insert into tables(business_id, location_id, label, token) select $1, id, 'X' || $2::text, $3 from locations where business_id = $1`, [B, i, randomUUID()]); });
    expect((await call('PATCH', `platform/businesses/${B}`, { planId: 'starter' })).body.error.code).toBe('PLAN_LIMIT');
  });
  it('sees counts and costs, and a restaurant sees neither', async () => {
    await mary(); await operator();
    const u = await call('GET', `platform/businesses/${B}/usage`);
    expect(u.body.months).toHaveLength(6);
    expect(JSON.stringify(u.body)).not.toContain('Mary');
    await signIn(boss.id);
    expect((await call('GET', `platform/businesses/${B}/usage`)).status).toBe(403);
  });
  it('changes a password only with the old one, and signs out other devices', async () => {
    const { hashSecret } = await import('../src/server/crypto');
    const h = await hashSecret('old-password'); await adminTx(q => q.query('update users set pw_hash = $2 where id = $1', [boss.id, h]));
    await signIn(boss.id); const first = jar.get('tl_staff')!; await signIn(boss.id);
    expect((await call('POST', 'me/password', { current: 'nope', next: 'a-new-password' })).body.error.code).toBe('WRONG_PASSWORD');
    expect((await call('POST', 'me/password', { current: 'old-password', next: 'a-new-password' })).status).toBe(200);
    expect((await call('GET', 'admin')).status).toBe(200);
    jar.set('tl_staff', first);
    expect((await call('GET', 'admin')).status).toBe(401);
  });
  it('never shows a margin as certain while a price is unknown', () => {
    const volumes = { verifications: 300, promotions: 400, emails: 0, aiQuestions: 600 };
    const some = monthly({ prices: { hosting: 10000, subscription: 5000 }, volumes, retry: 0 }, 10);
    expect([some.cost, some.margin]).toEqual([10000, 40000]);
    expect(some.unknown).toHaveLength(Object.keys(PRICES).length - 2); // no emails are planned, so their price is not needed
    expect(monthly({ prices: { hosting: 10000, monitoring: 0, verification: 1, promotion: 2, ai: 0.5, subscription: 5000 }, volumes, retry: 10 }, 1)).toEqual({ cost: 10000 + 330 + 880 + 330, income: 5000, margin: 5000 - 11540, unknown: [] });
  });
});

it('the API description covers every route and is up to date', () => {
  expect(undocumented()).toEqual([]);
  expect(JSON.parse(fs.readFileSync('docs/openapi.json', 'utf8'))).toEqual(JSON.parse(JSON.stringify(openapi())));
});
