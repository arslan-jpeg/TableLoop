import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { adminTx, closeDb, tenantTx } from '../src/server/db';
import { loadMenu, type Menu } from '../src/server/menu';
import { moveOrder, placeOrder, type Actor } from '../src/server/orders';
import { closeSeating, getBill, refundCheck, settleCheck, splitBill } from '../src/server/bills';
import { claimWelcome, confirmVerification, getWallet, holdBenefit, holdByCode, releaseHold, setConsent, startVerification } from '../src/server/loyalty';
import { normalizeContact, seal, unseal } from '../src/server/vault';

// Runs against the second restaurant so it does not depend on the other tests.
let B = '', menu: Menu, boss: Actor, table = 0, phone = 1000000;
const tx = <T>(fn: Parameters<typeof tenantTx<T>>[1]) => tenantTx(B, fn);
const code = (p: Promise<unknown>) => p.then(() => 'OK', e => e.code ?? e.message);
type S = { id: string; businessId: string; seatingId: string };

beforeAll(async () => {
  await adminTx(async q => {
    B = (await q.query(`select id from businesses where name = 'Saffron Yard'`)).rows[0].id;
    boss = (await q.query(`select id, name, role, business_id as "businessId" from users where business_id = $1 and role = 'manager'`, [B])).rows[0];
    const cat = async (n: string) => (await q.query('select id from categories where business_id = $1 and name = $2', [B, n])).rows[0].id;
    for (const [c, n, p] of [['Starters', 'Samosa', 30000], ['Starters', 'Chaat', 34000], ['Starters', 'Platter', 150000], ['Desserts & drinks', 'Lassi', 24000]] as const)
      await q.query('insert into dishes(business_id, category_id, name, price_minor) values ($1,$2,$3,$4)', [B, await cat(c), n, p]);
    await q.query(`delete from points_catalog_items where business_id = $1`, [B]);
    await q.query(`insert into points_catalog_items(business_id, dish_id, points) select business_id, id, 15 from dishes where business_id = $1 and name = 'Lassi'`, [B]);
    for (let i = 0; i < 40; i++) await q.query(`insert into tables(business_id, location_id, label, token) select $1, id, $2, $3 from locations where business_id = $1`, [B, `T${i}`, randomUUID()]);
  });
  menu = await tx(q => loadMenu(q, 'en'));
});
beforeEach(() => tx(q => q.query(`update locations set clock_offset_min = ceil(extract(epoch from (((now() at time zone timezone)::date + 1 + time '12:00') at time zone timezone) - now()) / 60)`)));
afterAll(closeDb);

const jump = (minutes: number) => tx(q => q.query('update locations set clock_offset_min = clock_offset_min + $1', [minutes]));
const DAY = 1440;
async function sit(...guests: (string | null)[]) {
  return tx(async q => {
    const t = (await q.query('select id from tables where label = $1', [`T${table++}`])).rows[0].id;
    const seatingId = (await q.query('insert into seatings(business_id, table_id) values ($1,$2) returning id', [B, t])).rows[0].id as string;
    const out: S[] = [];
    for (const [i, g] of (guests.length ? guests : [null]).entries())
      out.push({ businessId: B, seatingId, id: (await q.query(`insert into guest_sessions(business_id, seating_id, token_hash, label, expires_at, guest_id) values ($1,$2,$3,$4, now() + interval '1 day', $5) returning id`, [B, seatingId, randomUUID(), `Guest ${i + 1}`, g])).rows[0].id });
    return out;
  });
}
const lastCode = () => tx(async q => /^\d{6}/.exec((await q.query('select body from mock_messages order by id desc limit 1')).rows[0].body)![0]);
const me = (firstName = 'Mary') => ({ firstName, birthday: null, whatsapp: false, email: false });
async function signUp(s: S, value = `0300${phone++}`, kind: 'phone' | 'email' = 'phone', name = 'Mary') {
  const v = await tx(q => startVerification(q, s, kind, value));
  const c = await lastCode();
  const r = await tx(q => confirmVerification(q, s, v.id, c, me(name), null));
  if (!r.ok) throw r.error;
  return r.guestId;
}
async function eat(s: S, names: string[]) {
  const lines = names.map(n => { const d = menu.dishes.find(x => x.nameEn === n)!; return { dishId: d.id, qty: 1, optionIds: d.groups.filter(g => g.min).map(g => g.options[0].id), price: d.price }; });
  const o = await tx(q => placeOrder(q, s, { key: randomUUID(), lines: lines.map(({ price: _, ...l }) => l), note: '', allergyNote: '', expectedSubtotal: lines.reduce((a, l) => a + l.price, 0) }));
  for (const to of ['accepted', 'preparing', 'ready', 'served']) await tx(q => moveOrder(q, boss, o.id, to));
  return o.id;
}
async function pay(s: S, guestId: string | null | undefined, close = true) {
  const c = (await tx(q => splitBill(q, boss, s.seatingId, { mode: 'single' }))).checks.find(x => x.status === 'open')!;
  await tx(q => settleCheck(q, boss, c.id, { paymentType: 'card', tip: 0, posInvoice: '', posTotal: null, expectedTotal: c.options.card.total, guestId }));
  if (close) await tx(q => closeSeating(q, boss, s.seatingId, ''));
  return c;
}
const wallet = (g: string, s?: S) => tx(q => getWallet(q, B, g, s?.seatingId ?? null));
/** A guest who claimed and paid on the first visit. */
async function regular() {
  const [s] = await sit(), g = await signUp(s);
  await tx(q => claimWelcome(q, B, g, s.seatingId));
  await eat(s, ['Beef Nihari']);
  await pay(s, g);
  return g;
}

describe('contacts', () => {
  it('normalizes Pakistani mobile numbers and rejects bad ones', () => {
    for (const x of ['0300 1234567', '+92 300 1234567', '00923001234567', '923001234567']) expect(normalizeContact('phone', x).value).toBe('+923001234567');
    for (const x of ['12345', '0421234567', '+92421234567', 'hello']) expect(() => normalizeContact('phone', x)).toThrow();
    expect(normalizeContact('email', ' Mary@Example.com ').value).toBe('mary@example.com');
    expect(unseal(seal('+923001234567'))).toBe('+923001234567');
  });
  it('never stores a readable contact or code in the records', async () => {
    const [s] = await sit(); await signUp(s, '03007654321');
    const all = await adminTx(async q => JSON.stringify([(await q.query('select * from verified_contacts')).rows, (await q.query('select * from verification_attempts')).rows, (await q.query('select * from rewards')).rows]));
    expect(all).not.toContain('3007654321');
  });
  it('limits wrong codes, rejects reuse and limits requests', async () => {
    const [s] = await sit(), v = await tx(q => startVerification(q, s, 'phone', '03009999999')), right = await lastCode(), wrong = right === '000000' ? '111111' : '000000';
    const attempt = async (c: string) => { const r = await tx(q => confirmVerification(q, s, v.id, c, me(), null)); return r.ok ? 'OK' : r.error.code; };
    for (let i = 0; i < 5; i++) expect(await attempt(wrong)).toBe('WRONG_CODE');
    expect(await attempt(right)).toBe('CODE_EXPIRED');
    const v2 = await tx(q => startVerification(q, s, 'phone', '03009999999')), c2 = await lastCode();
    const use = () => tx(q => confirmVerification(q, s, v2.id, c2, me(), null)).then(r => r.ok);
    expect((await Promise.all([use(), use()])).sort()).toEqual([false, true]);
    await tx(q => startVerification(q, s, 'phone', '03009999999'));
    expect(await code(tx(q => startVerification(q, s, 'phone', '03009999999')))).toBe('TOO_MANY');
  });
  it('recovers the same wallet on a new phone and never merges two wallets', async () => {
    const [a] = await sit(), [b] = await sit(), g = await signUp(a, '03005550001');
    expect(await signUp(b, '+923005550001')).toBe(g);
    const [c] = await sit(), other = await signUp(c, '03005550002');
    const v = await tx(q => startVerification(q, c, 'phone', '03005550001')), k = await lastCode();
    const r = await tx(q => confirmVerification(q, c, v.id, k, me(), other));
    expect(!r.ok && r.error.code).toBe('CONTACT_IN_USE');
  });
  it('records permission only for verified contacts', async () => {
    const [s] = await sit(), g = await signUp(s);
    expect((await wallet(g)).consent).toEqual({ whatsapp: false, email: false });
    expect(await code(tx(q => setConsent(q, B, g, { whatsapp: false, email: true })))).toBe('NOT_VERIFIED');
    await tx(q => setConsent(q, B, g, { whatsapp: true, email: false }));
    expect((await wallet(g)).consent.whatsapp).toBe(true);
  });
});

describe('welcome reward', () => {
  it('follows the demo story: claim, pay, return, redeem once, 25 points', async () => {
    const [s] = await sit(), g = await signUp(s);
    await tx(q => claimWelcome(q, B, g, s.seatingId));
    const first = (await wallet(g)).reward!;
    expect(first.status).toBe('pending');
    await jump(60);
    await tx(q => claimWelcome(q, B, g, s.seatingId));
    expect((await wallet(g)).reward).toEqual(first); // same code, same deadline
    expect(await code(tx(q => holdBenefit(q, B, g, s.seatingId, { rewardId: first.id })))).toBe('NOT_YET');
    await eat(s, ['Beef Nihari']);
    await pay(s, g);
    expect((await wallet(g)).points.total).toBe(10);
    expect((await wallet(g)).reward!.status).toBe('active');

    const [same] = await sit(g); // later the same day
    expect(await code(tx(q => holdBenefit(q, B, g, same.seatingId, { rewardId: first.id })))).toBe('NOT_YET');
    await jump(9 * DAY);
    const [s2] = await sit(g);
    await tx(q => holdBenefit(q, B, g, s2.seatingId, { rewardId: first.id }));
    await eat(s2, ['Samosa']);
    expect((await tx(q => getBill(q, s2.seatingId))).subtotal).toBe(30000); // no main yet
    await eat(s2, ['Chaat', 'Beef Nihari']);
    const bill = await tx(q => getBill(q, s2.seatingId));
    expect(bill.subtotal).toBe(34000 + 99000); // cheapest starter is free
    const c = (await tx(q => splitBill(q, boss, s2.seatingId, { mode: 'single' }))).checks[0];
    const race = await Promise.all([1, 2].map(() => code(tx(q => settleCheck(q, boss, c.id, { paymentType: 'cash', tip: 0, posInvoice: '', posTotal: null, expectedTotal: c.options.cash.total, guestId: g })))));
    expect(race.sort()).toEqual(['ALREADY_PAID', 'OK']);
    const w = await wallet(g);
    expect(w.points.total).toBe(25);
    expect(w.reward!.status).toBe('redeemed');
  });
  it('can be held at only one table, even when two are tried together', async () => {
    const g = await regular(); await jump(DAY);
    const [a] = await sit(g), [b] = await sit(), w = (await wallet(g)).reward!;
    const r = await Promise.all([code(tx(q => holdBenefit(q, B, g, a.seatingId, { rewardId: w.id }))), code(tx(q => holdByCode(q, boss, b.seatingId, w.code.toLowerCase())))]);
    expect(r.sort()).toEqual(['IN_USE', 'OK']);
    expect(await code(tx(q => holdByCode(q, boss, b.seatingId, 'WRONGCODE1')))).toBe('WRONG_CODE');
  });
  it('expires at the exact minute, but a reward added before then is still honored at payment', async () => {
    const g = await regular(), w = (await wallet(g)).reward!;
    const left = await tx(async q => (await q.query(`select ceil(extract(epoch from ($1::timestamptz - app_now())) / 60)::int as m`, [w.expiresAt])).rows[0].m);
    await jump(left - 2);
    const [s] = await sit(g);
    await tx(q => holdBenefit(q, B, g, s.seatingId, { rewardId: w.id }));
    await eat(s, ['Chaat', 'Beef Nihari']);
    await jump(60);
    await pay(s, g);
    expect((await wallet(g)).reward!.status).toBe('redeemed');
    const g2 = await regular(); const w2 = (await wallet(g2)).reward!;
    await jump(336 * 60);
    const [s2] = await sit(g2);
    expect(await code(tx(q => holdBenefit(q, B, g2, s2.seatingId, { rewardId: w2.id })))).toBe('REWARD_EXPIRED');
    expect((await wallet(g2)).reward!.status).toBe('expired');
  });
  it('caps the discount, is released when unused, and is not multiplied by splitting', async () => {
    const g = await regular(); await jump(DAY);
    const id = (await wallet(g)).reward!.id, [s] = await sit(g, null);
    await tx(q => holdBenefit(q, B, g, s.seatingId, { rewardId: id }));
    await eat(s, ['Platter', 'Beef Nihari']);
    const b = await tx(q => splitBill(q, boss, s.seatingId, { mode: 'equal', people: 3 }));
    expect(b.checks.reduce((x, c) => x + c.subtotal, 0)).toBe(150000 - 80000 + 99000);
    await tx(q => releaseHold(q, B, b.benefits[0].id, g));
    const after = await tx(q => getBill(q, s.seatingId));
    expect([after.subtotal, after.checks.length]).toEqual([249000, 0]); // old bills are withdrawn
    expect((await wallet(g)).reward!.status).toBe('active');
  });
  it('goes back to waiting when its main course is cancelled', async () => {
    const g = await regular(); await jump(DAY);
    const id = (await wallet(g)).reward!.id, [s] = await sit(g);
    await tx(q => holdBenefit(q, B, g, s.seatingId, { rewardId: id }));
    await eat(s, ['Chaat']);
    const d = menu.dishes.find(x => x.nameEn === 'Beef Nihari')!;
    const o = await tx(q => placeOrder(q, s, { key: randomUUID(), lines: [{ dishId: d.id, optionIds: [], qty: 1 }], note: '', allergyNote: '', expectedSubtotal: d.price }));
    await tx(q => moveOrder(q, boss, o.id, 'accepted'));
    expect((await tx(q => getBill(q, s.seatingId))).lines.find(l => l.name === 'Chaat')!.total).toBe(0);
    await tx(q => moveOrder(q, boss, o.id, 'cancelled', 'test'));
    expect((await tx(q => getBill(q, s.seatingId))).subtotal).toBe(34000);
  });
  it('needs a phone by default and takes points back after a refund', async () => {
    const [s] = await sit(), g = await signUp(s, `a${phone++}@example.test`, 'email');
    expect(await code(tx(q => claimWelcome(q, B, g, s.seatingId)))).toBe('PHONE_NEEDED');
    const [r] = await sit(), h = await signUp(r);
    await tx(q => claimWelcome(q, B, h, r.seatingId));
    await eat(r, ['Beef Nihari']);
    const c = await pay(r, h, false);
    expect((await wallet(h)).reward!.status).toBe('active');
    await tx(q => refundCheck(q, boss, c.id, 'test refund'));
    const w = await wallet(h);
    expect([w.points.total, w.reward!.status]).toEqual([0, 'pending']);
  });
});

describe('points', () => {
  const give = (g: string, n: number) => tx(q => q.query(`insert into loyalty_entries(business_id, guest_id, points, source, source_id) values ($1,$2,$3,'adjustment',gen_random_uuid())`, [B, g, n]));
  it('buys a dish, keeps the old price for a held item and never overspends', async () => {
    const g = await regular(); await give(g, 10); // 20 points, one lassi costs 15
    const item = (await wallet(g)).catalog[0].id, [a] = await sit(g), [b] = await sit(g);
    const r = await Promise.all([a, b].map(s => code(tx(q => holdBenefit(q, B, g, s.seatingId, { itemId: item })))));
    expect(r.sort()).toEqual(['NOT_ENOUGH_POINTS', 'OK']);
    const s = r && (await wallet(g, a)).holds.length ? a : b;
    await tx(q => q.query('update points_catalog_items set points = 50 where id = $1', [item]));
    await eat(s, ['Lassi', 'Beef Nihari']);
    await pay(s, g);
    await tx(q => q.query('update points_catalog_items set points = 15 where id = $1', [item]));
    expect((await wallet(g)).points).toEqual({ total: 20 - 15 + 10, available: 15 });
  });
  it('spends points even when the free item is the whole bill', async () => {
    const g = await regular(); await give(g, 10);
    const [s] = await sit(g);
    const item = (await wallet(g)).catalog[0].id;
    await tx(q => holdBenefit(q, B, g, s.seatingId, { itemId: item }));
    await eat(s, ['Lassi']);
    const cashier = { ...boss, role: 'cashier' };
    expect(await code(tx(q => closeSeating(q, cashier, s.seatingId, '')))).toBe('UNPAID');
    const c = await pay(s, g);
    expect(c.subtotal).toBe(0);
    expect((await wallet(g)).points.total).toBe(5); // spent 15, and a free bill earns no visit points
  });
  it('gives one visit per guest per table and lets each guest earn on split bills', async () => {
    const [x, y] = await sit(null, null), gx = await signUp(x), gy = await signUp(y);
    await eat(x, ['Beef Nihari']); await eat(y, ['Chaat', 'Chaat']);
    const b = await tx(q => splitBill(q, boss, x.seatingId, { mode: 'guest' }));
    expect(b.checks.map(c => c.guestId)).toEqual([gx, gy]);
    for (const c of b.checks) await tx(q => settleCheck(q, boss, c.id, { paymentType: 'card', tip: 0, posInvoice: '', posTotal: null, expectedTotal: c.options.card.total }));
    await eat(x, ['Lassi']);
    await pay(x, gx);
    expect((await wallet(gx)).points.total).toBe(10);
    expect((await wallet(gy)).points.total).toBe(10);
    const [z] = await sit(); await eat(z, ['Lassi']);
    expect(await code(pay(z, gx))).toBe('INVALID'); // not at this table
  });
  it('waits for the food to be served before giving points', async () => {
    const [s] = await sit(), g = await signUp(s), d = menu.dishes.find(x => x.nameEn === 'Lassi')!;
    const o = await tx(q => placeOrder(q, s, { key: randomUUID(), lines: [{ dishId: d.id, optionIds: [], qty: 1 }], note: '', allergyNote: '', expectedSubtotal: d.price }));
    await tx(q => moveOrder(q, boss, o.id, 'accepted'));
    await pay(s, g, false);
    expect((await wallet(g)).points.total).toBe(0);
    for (const to of ['preparing', 'ready', 'served']) await tx(q => moveOrder(q, boss, o.id, to));
    expect((await wallet(g)).points.total).toBe(10);
  });
});
