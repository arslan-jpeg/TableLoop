import { z } from 'zod';
import { adminTx, tenantTx, type Q } from './db';
import { AppError, notFound } from './errors';
import { checkSecret, hashSecret, newToken, sha } from './crypto';
import { COOKIE, currentDevice, currentSupport, currentGuest, currentUser, currentWallet, endStaffSession, setCookie, type Guest } from './auth';
import { clearLimit, limit } from './limit';
import { loadMenu } from './menu';
import { audit, listOrders, moveOrder, notify, placeOrder, type Actor } from './orders';
import { closeSeating, daySummary, getBill, refundCheck, settleCheck, splitBill } from './bills';
import { aiModel, aiReady, askMenu } from './assistant-ai';
import { liveStream } from './live';
import { PAYMENT_TYPES } from '../lib/money';
import { LANGUAGES } from '../lib/i18n';
import { register } from './routes2';
import { register as registerMessages, workerAge } from './routes3';
import { register as registerGrowth } from './routes5';
import { screenTexts } from './translate';
import { isPractice } from './vault';

type Ctx = { req: Request; p: string[]; body: unknown; raw: string; url: URL; ip: string };
type Run = ((c: Ctx) => Promise<unknown>) & { who?: string };
type Route = { method: string; pattern: string; path: RegExp; run: Run };
export const routes: Route[] = [];
const as = (who: string, run: Run): Run => Object.assign(run, { who });
const on = (method: string, path: string, run: Run) =>
  routes.push({ method, pattern: path, path: new RegExp(`^${path.replace(/:id/g, '([0-9a-f-]{36})').replace(/:token/g, '([\\w-]{10,64})').replace(/:code/g, '([\\w-]{4,40})').replace(/:plan/g, '([a-z0-9_-]{1,30})')}$`), run });

const SERVICE = ['owner', 'manager', 'cashier', 'waiter'], TILL = ['owner', 'manager', 'cashier'], BOSS = ['owner', 'manager'], ALL = [...SERVICE, 'kitchen'];
const asStaff = (roles: string[], fn: (q: Q, u: Actor, c: Ctx) => Promise<unknown>) => as(roles.join(', '), async (c: Ctx) => {
  const u = await currentUser();
  if (!u) throw new AppError('SIGN_IN', 'Please sign in.', 401);
  const s = u.role === 'platform' ? await currentSupport(u.id) : null;
  if (s) {
    if (c.req.method !== 'GET') throw new AppError('READ_ONLY', 'Support access is for looking only. Nothing was changed.', 403);
    return tenantTx(s.businessId, q => fn(q, { ...u, businessId: s.businessId } as Actor, c));
  }
  if (!u.businessId || !roles.includes(u.role)) throw new AppError('FORBIDDEN', 'Your role does not allow this.', 403);
  return tenantTx(u.businessId, q => fn(q, u as Actor, c));
});
const asGuest = (fn: (q: Q, g: Guest, c: Ctx) => Promise<unknown>) => as('guest', async (c: Ctx) => {
  const g = await currentGuest();
  if (!g) throw new AppError('SCAN_AGAIN', 'Please scan the QR code on your table.', 401);
  return tenantTx(g.businessId, q => fn(q, g, c));
});
const asPlatform = (fn: (q: Q, u: { id: string }, c: Ctx) => Promise<unknown>) => as('platform', async (c: Ctx) => {
  const u = await currentUser();
  if (!u) throw new AppError('SIGN_IN', 'Please sign in.', 401);
  if (u.role !== 'platform') throw new AppError('FORBIDDEN', 'Only the platform operator can do this.', 403);
  return adminTx(q => fn(q, u, c));
});
function log(q: Q, businessId: string | null, userId: string, action: string, detail: object) {
  return q.query('insert into audit_log(business_id, user_id, action, detail) values ($1,$2,$3,$4)', [businessId, userId, action, JSON.stringify(detail)]);
}

const kit = { on, asStaff, asGuest, asPlatform, log, SERVICE, BOSS };
export type Kit = typeof kit;
register(kit);
registerMessages(kit);
registerGrowth(kit);

const text = (max: number) => z.string().trim().max(max);
const name = text(80).min(1), minor = z.number().int().min(0).max(100_000_000), uuid = z.uuid();
const lang = (c: Ctx) => { const l = c.url.searchParams.get('lang') ?? 'en'; return l in LANGUAGES ? l : 'en'; };
const startSession = async (q: Q, userId: string, hours: number) => {
  const t = newToken();
  await q.query(`insert into sessions(token_hash, user_id, expires_at) values ($1,$2, now() + make_interval(hours => $3))`, [sha(t), userId, hours]);
  return t;
};

/* ---------- Guests ---------- */
const tableByToken = async (q: Q, token: string) => (await q.query(
  `select t.id, t.label, t.business_id, b.name, service_open(b) as open, l.languages, l.accepting_orders from tables t
   join businesses b on b.id = t.business_id join locations l on l.id = t.location_id where t.token = $1 and t.active`, [token])).rows[0];
const badLink = () => new AppError('BAD_LINK', 'This QR code is no longer valid. Please ask staff for help.', 404);

on('GET', 'table-links/:token', async c => {
  const t = await adminTx(q => tableByToken(q, c.p[0]));
  if (!t) throw badLink();
  const texts = await tenantTx(t.business_id, async q => { const r: Record<string, object> = {}; for (const l of t.languages) r[l] = await screenTexts(q, l); return r; });
  return { table: t.label, business: t.name, languages: t.languages, open: t.accepting_orders && t.open, texts };
});
on('POST', 'table-sessions', async c => {
  const { token } = z.object({ token: text(64) }).parse(c.body);
  limit(`join:${c.ip}`, 60, 60);
  const t = await adminTx(q => tableByToken(q, token));
  if (!t) throw badLink();
  const existing = await currentGuest(), wallet = await currentWallet(t.business_id); // a returning phone is recognised
  const made = await tenantTx(t.business_id, async q => {
    await q.query('select 1 from tables where id = $1 for update', [t.id]);
    // A scan nobody ordered from is forgotten after two hours.
    await q.query(
      `update seatings s set status = 'closed', closed_at = now(), close_reason = 'unused' where table_id = $1 and status = 'requested'
       and created_at < now() - interval '2 hours' and not exists (select 1 from orders o where o.seating_id = s.id)`, [t.id]);
    let s = (await q.query(`select id from seatings where table_id = $1 and status <> 'closed'`, [t.id])).rows[0];
    if (s && existing?.seatingId === s.id) return null;
    s ??= (await q.query('insert into seatings(business_id, table_id) values ($1,$2) returning id', [t.business_id, t.id])).rows[0];
    const n = (await q.query('select count(*) as n from guest_sessions where seating_id = $1', [s.id])).rows[0].n + 1;
    if (n > 40) throw new AppError('TOO_MANY', 'Too many phones have joined this table. Please ask staff.', 429);
    const tok = newToken();
    await q.query(`insert into guest_sessions(business_id, seating_id, token_hash, label, expires_at, guest_id) values ($1,$2,$3,$4, now() + interval '24 hours', $5)`,
      [t.business_id, s.id, sha(tok), `Guest ${n}`, wallet?.guestId ?? null]);
    return tok;
  });
  if (made) await setCookie(COOKIE.guest, made, 1);
  return { ok: true };
});
on('GET', 'guest', asGuest(async (q, g) => {
  const s = (await q.query(`select s.status, t.label as "table" from seatings s join tables t on t.id = s.table_id where s.id = $1`, [g.seatingId])).rows[0];
  const orders = await listOrders(q, { seatingId: g.seatingId });
  return {
    me: g.label, seating: s, bill: (({ guests: _, referrals: _r, ...b }) => b)(await getBill(q, g.seatingId)),
    orders: orders.map(({ guestId, ...o }) => ({ ...o, mine: guestId === g.id, allergyNote: guestId === g.id ? o.allergyNote : '', note: guestId === g.id ? o.note : '' })),
  };
}));
on('GET', 'menu', asGuest(async (q, _g, c) => ({ ...(await loadMenu(q, lang(c))), aiOn: aiReady() && (await q.query('select ai_cap_cents as c from businesses')).rows[0].c > 0 })));
on('POST', 'orders', asGuest((q, g, c) => {
  limit(`order:${g.id}`, 15, 600);
  return placeOrder(q, g, z.object({
    key: text(64).min(8), note: text(300).default(''), allergyNote: text(300).default(''), expectedSubtotal: minor,
    lines: z.array(z.object({ dishId: uuid, optionIds: z.array(uuid).max(20), qty: z.number().int().min(1).max(20) })).min(1).max(40),
  }).parse(c.body));
}));
on('POST', 'chat', async c => {
  const g = await currentGuest();
  if (!g) throw new AppError('SCAN_AGAIN', 'Please scan the QR code on your table.', 401);
  limit(`chat:${g.id}`, 30, 300);
  const b = z.object({ question: text(300).min(1), previous: z.array(uuid).max(6).default([]) }).parse(c.body);
  const { text: reply, dishIds, askStaff } = await askMenu(g.businessId, b.question, lang(c), b.previous);
  return { text: reply, dishIds, askStaff };
});
on('POST', 'assistance', asGuest(async (q, g, c) => {
  const b = z.object({ kind: z.enum(['help', 'allergy', 'bill', 'split']), message: text(300).default('') }).parse(c.body);
  limit(`help:${g.id}`, 10, 300);
  const s = (await q.query('select status from seatings where id = $1', [g.seatingId])).rows[0];
  if (s.status === 'closed') throw new AppError('SEATING_CLOSED', 'This table has been closed. Please scan the QR code again.', 409);
  const open = (await q.query(`select id from assistance_requests where seating_id = $1 and kind = $2 and status = 'open'`, [g.seatingId, b.kind])).rows[0];
  if (open) await q.query('update assistance_requests set message = $2 where id = $1', [open.id, b.message]);
  else await q.query('insert into assistance_requests(business_id, seating_id, guest_session_id, kind, message) values ($1,$2,$3,$4,$5)', [g.businessId, g.seatingId, g.id, b.kind, b.message]);
  await notify(q, g.businessId, g.seatingId);
  return { ok: true };
}));

/* ---------- Sign-in ---------- */
on('GET', 'me', async () => {
  const u = await currentUser(), d = await currentDevice();
  const staff = d ? await adminTx(async q => (await q.query(`select id, name, role from users where business_id = $1 and active and pin_hash is not null order by name`, [d.businessId])).rows) : [];
  return { user: u && { name: u.name, role: u.role }, device: d && { label: d.label, staff } };
});
on('POST', 'login', async c => {
  const b = z.object({ email: text(200).toLowerCase(), password: z.string().max(200) }).parse(c.body);
  const key = `login:${c.ip}:${b.email}`;
  limit(key, 8, 600);
  return adminTx(async q => {
    const u = (await q.query('select id, role, pw_hash, active from users where email = $1', [b.email])).rows[0];
    const ok = await checkSecret(b.password, u?.pw_hash ?? null);
    if (!ok || !u.active) throw new AppError('WRONG_LOGIN', 'That email or password is not right.', 401);
    clearLimit(key);
    await setCookie(COOKIE.staff, await startSession(q, u.id, 24 * 7), 7);
    return { role: u.role };
  });
});
on('POST', 'staff/pin-login', async c => {
  const b = z.object({ userId: uuid, pin: z.string().regex(/^\d{4,6}$/, 'Enter your 4 to 6 digit PIN.') }).parse(c.body);
  const d = await currentDevice();
  if (!d) throw new AppError('DEVICE_UNKNOWN', 'This device is not registered. Sign in with email first.', 403);
  const key = `pin:${d.id}:${b.userId}`;
  limit(key, 5, 600);
  return adminTx(async q => {
    const u = (await q.query('select id, role, pin_hash from users where id = $1 and business_id = $2 and active', [b.userId, d.businessId])).rows[0];
    if (!(await checkSecret(b.pin, u?.pin_hash ?? null))) throw new AppError('WRONG_PIN', 'That PIN is not right.', 401);
    clearLimit(key);
    await setCookie(COOKIE.staff, await startSession(q, u.id, 12), 0.5);
    return { role: u.role };
  });
});
on('POST', 'logout', async () => { await endStaffSession(); return { ok: true }; });

/* ---------- Kitchen and floor ---------- */
const place = async (q: Q) => (await q.query('select b.name, l.pos_mode as "posMode", l.accepting_orders as accepting from businesses b join locations l on l.business_id = b.id limit 1')).rows[0];
on('GET', 'staff/orders', asStaff(ALL, async (q, u) => {
  const p = await place(q);
  return { business: p.name, posMode: p.posMode, role: u.role, orders: await listOrders(q, {}) };
}));
on('PATCH', 'staff/orders/:id/status', asStaff(ALL, (q, u, c) => {
  const b = z.object({ status: z.enum(['accepted', 'rejected', 'preparing', 'ready', 'served', 'cancelled']), reason: text(200).default('') }).parse(c.body);
  return moveOrder(q, u, c.p[0], b.status, b.reason);
}));
on('POST', 'staff/orders/:id/pos-entered', asStaff(SERVICE, async (q, u, c) => {
  const r = await q.query(`update orders set pos_entered_at = now() where id = $1 and pos_entered_at is null and status not in ('submitted','rejected','cancelled') returning seating_id`, [c.p[0]]);
  if (r.rows[0]) await notify(q, u.businessId, r.rows[0].seating_id);
  return { ok: true };
}));
on('GET', 'staff/floor', asStaff(SERVICE, async (q, u) => {
  const tables = (await q.query(
    `select t.id, t.label, s.id as "seatingId", s.status, s.created_at as since,
       (select count(*) from guest_sessions g where g.seating_id = s.id) as guests,
       (select count(*) from orders o where o.seating_id = s.id and o.status = 'submitted') as waiting,
       (select count(*) from orders o where o.seating_id = s.id and o.status = 'ready') as ready,
       (select coalesce(sum(l.total_minor),0) from orders o join order_lines l on l.order_id = o.id where o.seating_id = s.id and o.status not in ('submitted','rejected','cancelled'))
         - (select coalesce(sum(h.amount_minor),0) from benefit_holds h where h.seating_id = s.id and h.status in ('held','committed')) as subtotal
     from tables t left join seatings s on s.table_id = t.id and s.status <> 'closed' where t.active order by length(t.label), t.label`)).rows;
  const help = (await q.query(
    `select a.id, a.kind, a.message, a.created_at as "createdAt", a.seating_id as "seatingId", t.label as "table", g.label as guest
     from assistance_requests a join seatings s on s.id = a.seating_id join tables t on t.id = s.table_id left join guest_sessions g on g.id = a.guest_session_id
     where a.status = 'open' order by a.created_at`)).rows;
  const p = await place(q);
  return { role: u.role, name: u.name, business: p.name, posMode: p.posMode, accepting: p.accepting, tables, help };
}));
on('POST', 'staff/seatings', asStaff(SERVICE, async (q, u, c) => {
  const { tableId } = z.object({ tableId: uuid }).parse(c.body);
  if (!(await q.query('select id from tables where id = $1 and active for update', [tableId])).rows[0]) throw notFound('That table');
  const r = await q.query(`update seatings set status = 'open', opened_at = now() where table_id = $1 and status = 'requested' returning id`, [tableId]);
  if (!r.rows[0] && !(await q.query(`select 1 from seatings where table_id = $1 and status = 'open'`, [tableId])).rows[0])
    await q.query(`insert into seatings(business_id, table_id, status, opened_at) values ($1,$2,'open',now())`, [u.businessId, tableId]);
  await notify(q, u.businessId);
  return { ok: true };
}));
on('POST', 'staff/seatings/:id/close', asStaff(SERVICE, async (q, u, c) => {
  await closeSeating(q, u, c.p[0], z.object({ reason: text(200).default('') }).parse(c.body).reason);
  return { ok: true };
}));
on('GET', 'staff/seatings/:id/bill', asStaff(SERVICE, async (q, _u, c) => ({ bill: await getBill(q, c.p[0]), orders: await listOrders(q, { seatingId: c.p[0] }) })));
on('POST', 'staff/seatings/:id/split', asStaff(SERVICE, (q, u, c) => splitBill(q, u, c.p[0], z.discriminatedUnion('mode', [
  z.object({ mode: z.literal('single') }), z.object({ mode: z.literal('guest') }),
  z.object({ mode: z.literal('equal'), people: z.number().int().min(2).max(30) }),
  z.object({ mode: z.literal('items'), parts: z.array(z.array(uuid).max(200)).min(1).max(30) }),
]).parse(c.body))));
on('POST', 'staff/checks/:id/settle', asStaff(TILL, (q, u, c) => settleCheck(q, u, c.p[0], z.object({
  paymentType: z.enum(PAYMENT_TYPES), tip: minor.default(0), posInvoice: text(60).default(''), posTotal: minor.nullable().default(null), expectedTotal: minor, guestId: uuid.nullable().optional(),
}).parse(c.body))));
on('POST', 'staff/checks/:id/refund', asStaff(BOSS, async (q, u, c) => {
  await refundCheck(q, u, c.p[0], z.object({ reason: text(200).min(3, 'Please give a reason.') }).parse(c.body).reason);
  return { ok: true };
}));
on('POST', 'staff/assistance/:id/done', asStaff(SERVICE, async (q, u, c) => {
  const r = await q.query(`update assistance_requests set status = 'done', done_at = now() where id = $1 and status = 'open' returning seating_id`, [c.p[0]]);
  if (r.rows[0]) await notify(q, u.businessId, r.rows[0].seating_id);
  return { ok: true };
}));
on('GET', 'staff/day', asStaff(TILL, (q, _u, c) => daySummary(q, z.iso.date().nullable().parse(c.url.searchParams.get('day')))));
on('POST', 'staff/cash-closings', asStaff(TILL, async (q, u, c) => {
  const { counted } = z.object({ counted: minor }).parse(c.body);
  const d = await daySummary(q, null);
  await q.query('insert into cash_closings(business_id, day, expected_minor, counted_minor, by_user) values ($1,$2,$3,$4,$5)', [u.businessId, d.day, d.cashExpected, counted, u.id]);
  await audit(q, u, 'cash.closed', { day: d.day, expected: d.cashExpected, counted });
  return daySummary(q, null);
}));
on('PATCH', 'staff/availability', asStaff(ALL, async (q, u, c) => {
  const b = z.object({ dishId: uuid, available: z.boolean() }).parse(c.body);
  const r = await q.query('update dishes set available = $2 where id = $1 returning name', [b.dishId, b.available]);
  if (!r.rows[0]) throw notFound('That dish');
  await audit(q, u, b.available ? 'dish.available' : 'dish.sold_out', { name: r.rows[0].name });
  await notify(q, u.businessId);
  return { ok: true };
}));

/* ---------- Restaurant admin ---------- */
on('GET', 'admin', asStaff(BOSS, async (q, u) => {
  const tr = (await q.query(`select entity_id as id, name from translations where lang = 'ur'`)).rows;
  return {
    role: u.role, name: u.name, menu: await loadMenu(q, 'en'), urdu: Object.fromEntries(tr.map(t => [t.id, t.name])),
    tables: (await q.query('select id, label, token, active from tables order by length(label), label')).rows,
    staff: (await q.query('select id, name, email, role, active from users order by active desc, role, name')).rows,
    devices: (await q.query('select id, label from staff_devices where active order by created_at')).rows,
    audit: (await q.query('select a.id, a.action, a.detail, a.created_at as "at", u.name from audit_log a left join users u on u.id = a.user_id order by a.id desc limit 50')).rows,
    day: await daySummary(q, null), baseUrl: process.env.BASE_URL ?? '', practice: isPractice(),
    plan: (await q.query('select status, trial_ends as "trialEnds", paid_until as "paidUntil", order_until as "orderUntil", trial_ends < current_date as "trialOver", paid_until < current_date as late from businesses')).rows[0],
    setup: (await q.query('select setup_done as done, exists (select 1 from orders) as ordered, (select welcome_on or points_on from loyalty_settings limit 1) as rewards from locations order by name limit 1')).rows[0],
    support: u.role === 'platform' ? (await currentSupport(u.id))?.until ?? null : null,
  };
}));
const words = z.array(text(30)).max(15);
export const dishBody = z.object({
  categoryId: uuid, name, nameUr: text(80).default(''), description: text(300).default(''), price: minor, emoji: text(16).default('🍽️'), available: z.boolean(),
  tags: words, allergens: words, crossContact: words, freeFrom: words,
}).refine(d => !d.freeFrom.some(a => d.allergens.includes(a) || d.crossContact.includes(a)), { message: 'A dish cannot be free from an allergen it contains or may contain.' });
export async function saveDish(q: Q, u: Actor, id: string | null, b: z.infer<typeof dishBody>, quiet = false) {
  const v = [b.categoryId, b.name, b.description, b.price, b.emoji, b.available, b.tags, b.allergens, b.crossContact, b.freeFrom];
  if (id) {
    // Changing the description or allergens removes the approval until someone checks it again.
    const r = await q.query(
      `update dishes set recipe_version = recipe_version + (case when (description, allergens, cross_contact, free_from) is distinct from ($4::text, $9::text[], $10::text[], $11::text[]) then 1 else 0 end),
         category_id=$2, name=$3, description=$4, price_minor=$5, emoji=$6, available=$7, tags=$8, allergens=$9, cross_contact=$10, free_from=$11 where id=$1 returning id`, [id, ...v]);
    if (!r.rows[0]) throw notFound('That dish');
  } else {
    id = (await q.query(
      `insert into dishes(category_id,name,description,price_minor,emoji,available,tags,allergens,cross_contact,free_from,business_id,sort) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,999) returning id`,
      [...v, u.businessId])).rows[0].id as string;
  }
  if (b.nameUr) await q.query(`insert into translations(business_id, entity_id, lang, name) values ($1,$2,'ur',$3) on conflict (entity_id, lang) do update set name = excluded.name, approved = translations.approved or translations.description = ''`, [u.businessId, id, b.nameUr]);
  else await q.query(`delete from translations where entity_id = $1 and lang = 'ur'`, [id]);
  if (!quiet) { await audit(q, u, 'dish.saved', { name: b.name, price: b.price }); await notify(q, u.businessId); }
  return { id };
}
on('POST', 'admin/dishes', asStaff(BOSS, (q, u, c) => saveDish(q, u, null, dishBody.parse(c.body))));
on('PATCH', 'admin/dishes/:id', asStaff(BOSS, (q, u, c) => saveDish(q, u, c.p[0], dishBody.parse(c.body))));
on('POST', 'admin/dishes/:id/approve', asStaff(BOSS, async (q, u, c) => {
  const r = await q.query('update dishes set approved_version = recipe_version, approved_by = $2, approved_at = now() where id = $1 returning name', [c.p[0], u.id]);
  if (!r.rows[0]) throw notFound('That dish');
  await audit(q, u, 'dish.allergens_approved', { name: r.rows[0].name });
  return { ok: true };
}));
on('POST', 'admin/dishes/:id/archive', asStaff(BOSS, async (q, u, c) => {
  const r = await q.query('update dishes set archived = true, available = false where id = $1 returning name', [c.p[0]]);
  if (!r.rows[0]) throw notFound('That dish');
  await audit(q, u, 'dish.removed', { name: r.rows[0].name });
  await notify(q, u.businessId);
  return { ok: true };
}));
on('POST', 'admin/categories', asStaff(BOSS, async (q, u, c) => {
  const b = z.object({ name, nameUr: text(80).default('') }).parse(c.body);
  const id = (await q.query(`insert into categories(business_id, location_id, name, sort) select $1, l.id, $2, 99 from locations l limit 1 returning id`, [u.businessId, b.name])).rows[0].id;
  if (b.nameUr) await q.query(`insert into translations(business_id, entity_id, lang, name) values ($1,$2,'ur',$3)`, [u.businessId, id, b.nameUr]);
  await notify(q, u.businessId);
  return { id };
}));
on('PATCH', 'admin/settings', asStaff(BOSS, async (q, u, c) => {
  const bp = z.number().int().min(0).max(10000);
  const b = z.object({
    name, address: text(200), phone: text(40), feeBp: z.number().int().min(0).max(5000), accepting: z.boolean(), posMode: z.enum(['companion', 'standalone']),
    languages: z.array(z.string().refine(l => l in LANGUAGES, 'Unknown language')).min(1).refine(l => l.includes('en'), 'English is the fallback and stays on.'),
    rates: z.object({ cash: bp, card: bp, wallet: bp, bank: bp }),
    allergenLangs: z.array(z.string().refine(l => l in LANGUAGES && l !== 'en', 'Unknown language')).default([]),
  }).parse(c.body);
  const was = (await q.query('select allergen_langs as a from locations')).rows[0].a as string[];
  const l = (await q.query('update locations set name=$1, address=$2, phone=$3, service_fee_bp=$4, accepting_orders=$5, pos_mode=$6, languages=$7, allergen_langs=$8 returning id, timezone',
    [b.name, b.address, b.phone, b.feeBp, b.accepting, b.posMode, b.languages, b.allergenLangs])).rows[0];
  if ([...was].sort().join() !== [...b.allergenLangs].sort().join()) await audit(q, u, 'allergen_wording.checked', { name: b.allergenLangs.map(x => LANGUAGES[x].name).join(', ') || 'English only' });
  for (const p of PAYMENT_TYPES) {
    await q.query(
      `insert into tax_rates(business_id, location_id, payment_type, rate_bp, effective_from) values ($1,$2,$3,$4,app_today())
       on conflict (location_id, payment_type, effective_from) do update set rate_bp = excluded.rate_bp`, [u.businessId, l.id, p, b.rates[p]]);
  }
  await q.query(`update locations set setup_done = array_append(array_remove(setup_done, 'tax'), 'tax')`);
  await audit(q, u, 'settings.saved', { rates: b.rates, feeBp: b.feeBp });
  await notify(q, u.businessId);
  return { ok: true };
}));
on('POST', 'admin/tables', asStaff(BOSS, async (q, u, c) => {
  const { label } = z.object({ label: text(20).min(1) }).parse(c.body);
  const n = (await q.query('select (select count(*) from tables where active) as n, (select id from locations limit 1) as loc')).rows[0];
  const max = await adminTx(async a => (await a.query('select p.max_tables as m, p.name from businesses b join plans p on p.id = b.plan_id where b.id = $1', [u.businessId])).rows[0]);
  if (n.n >= max.m) throw new AppError('PLAN_LIMIT', `The ${max.name} plan allows ${max.m} tables.`, 409);
  const r = await q.query('insert into tables(business_id, location_id, label, token) values ($1,$2,$3,$4) on conflict do nothing returning id', [u.businessId, n.loc, label, newToken()]);
  if (!r.rows[0]) throw new AppError('DUPLICATE', `Table ${label} already exists.`, 409);
  return { ok: true };
}));
on('POST', 'admin/tables/:id/rotate', asStaff(BOSS, async (q, u, c) => {
  const r = await q.query('update tables set token = $2 where id = $1 returning label', [c.p[0], newToken()]);
  if (!r.rows[0]) throw notFound('That table');
  await audit(q, u, 'table.qr_replaced', { table: r.rows[0].label });
  return { ok: true };
}));
const staffBody = z.object({
  name, role: z.enum(['manager', 'cashier', 'waiter', 'kitchen']), email: z.union([z.email(), z.literal('')]).default(''), password: z.string().max(200).default(''),
  pin: z.union([z.string().regex(/^\d{4,6}$/, 'A PIN is 4 to 6 digits.'), z.literal('')]).default(''),
});
on('POST', 'admin/staff', asStaff(BOSS, async (q, u, c) => {
  const b = staffBody.parse(c.body), email = b.email.toLowerCase();
  if (b.role === 'manager' && u.role !== 'owner') throw new AppError('FORBIDDEN', 'Only the owner can add a manager.', 403);
  if (email ? b.password.length < 8 : !b.pin) throw new AppError('INVALID', 'Give a PIN, or an email with a password of at least 8 characters.');
  await adminTx(async a => {
    if (email && (await a.query('select 1 from users where email = $1', [email])).rows[0]) throw new AppError('DUPLICATE', 'That email is already in use.', 409);
    await a.query('insert into users(business_id, name, email, pw_hash, pin_hash, role) values ($1,$2,$3,$4,$5,$6)',
      [u.businessId, b.name, email || null, email ? await hashSecret(b.password) : null, b.pin ? await hashSecret(b.pin) : null, b.role]);
  });
  await audit(q, u, 'staff.added', { name: b.name, role: b.role });
  return { ok: true };
}));
on('PATCH', 'admin/staff/:id', asStaff(BOSS, async (q, u, c) => {
  const { active } = z.object({ active: z.boolean() }).parse(c.body);
  const t = (await q.query('select role, name from users where id = $1', [c.p[0]])).rows[0];
  if (!t) throw notFound('That staff member');
  if (t.role === 'owner' || c.p[0] === u.id || (t.role === 'manager' && u.role !== 'owner')) throw new AppError('FORBIDDEN', 'You cannot change this person.', 403);
  await adminTx(async a => {
    await a.query('update users set active = $2 where id = $1 and business_id = $3', [c.p[0], active, u.businessId]);
    if (!active) await a.query('delete from sessions where user_id = $1', [c.p[0]]);
  });
  await audit(q, u, active ? 'staff.enabled' : 'staff.disabled', { name: t.name });
  return { ok: true };
}));
on('POST', 'admin/devices', asStaff(BOSS, async (q, u, c) => {
  const { label } = z.object({ label: name }).parse(c.body), t = newToken();
  await adminTx(a => a.query('insert into staff_devices(business_id, token_hash, label) values ($1,$2,$3)', [u.businessId, sha(t), label]));
  await setCookie(COOKIE.device, t, 365);
  await audit(q, u, 'device.registered', { label });
  return { ok: true };
}));
on('POST', 'admin/devices/:id/remove', asStaff(BOSS, async (q, u, c) => {
  await adminTx(a => a.query('update staff_devices set active = false where id = $1 and business_id = $2', [c.p[0], u.businessId]));
  await audit(q, u, 'device.removed', { id: c.p[0] });
  return { ok: true };
}));

/* ---------- Platform operator ---------- */
on('GET', 'platform', asPlatform(async (q, u) => ({
  costs: (await q.query('select costs from platform_settings')).rows[0]?.costs ?? null,
  support: (await q.query('select business_id as "businessId", expires_at as until from support_access where user_id = $1 and ended_at is null and expires_at > now() order by started_at desc limit 1', [u.id])).rows[0] ?? null,
  ai: { ready: aiReady(), model: aiModel() }, workerAge: await workerAge(),
  alerts: (await q.query('select count(*) as n from incidents where resolved_at is null')).rows[0].n,
  plans: (await q.query('select id, name, price_minor as price, max_tables as "maxTables" from plans order by price_minor')).rows,
  businesses: (await q.query(
    `select b.id, b.name, b.city, b.status, b.plan_id as "planId", b.trial_ends as "trialEnds", b.paid_until as "paidUntil", b.order_until as "orderUntil", coalesce(b.paid_until, b.trial_ends) < (now() at time zone 'Asia/Karachi')::date as late,
      (select count(*) from tables t where t.business_id = b.id and t.active) as tables,
      (select count(*) from orders o where o.business_id = b.id and o.created_at > now() - interval '30 days') as "orders30",
      (select coalesce(sum(amount_minor),0) from subscription_payments p where p.business_id = b.id) as paid,
      b.ai_cap_cents as "aiCap", coalesce(a.questions, 0) as "aiQuestions", coalesce(a.failures, 0) as "aiFailures", coalesce(a.cost_micro, 0)::float8 / 10000 as "aiCents",
      (select email from users u where u.business_id = b.id and u.role = 'owner' order by created_at limit 1) as owner
     from businesses b left join ai_usage a on a.business_id = b.id and a.month = date_trunc('month', now() at time zone 'Asia/Karachi')::date order by b.created_at`)).rows,
})));
on('POST', 'platform/businesses', asPlatform(async (q, u, c) => {
  const b = z.object({
    name, city: name, planId: text(30), tables: z.number().int().min(1).max(200), ownerName: name, ownerEmail: z.email(),
    ownerPassword: z.string().min(8, 'The password needs at least 8 characters.').max(200),
  }).parse(c.body);
  const plan = (await q.query('select max_tables as m from plans where id = $1', [b.planId])).rows[0], email = b.ownerEmail.toLowerCase();
  if (!plan) throw notFound('That plan');
  if (b.tables > plan.m) throw new AppError('PLAN_LIMIT', `That plan allows ${plan.m} tables.`);
  if ((await q.query('select 1 from users where email = $1', [email])).rows[0]) throw new AppError('DUPLICATE', 'That email is already in use.', 409);
  const id = (await q.query(`insert into businesses(name, city, plan_id, trial_ends) values ($1,$2,$3, current_date + 14) returning id`, [b.name, b.city, b.planId])).rows[0].id;
  const loc = (await q.query('insert into locations(business_id, name) values ($1,$2) returning id', [id, b.name])).rows[0].id;
  for (const p of PAYMENT_TYPES) await q.query(`insert into tax_rates(business_id, location_id, payment_type, rate_bp, effective_from) values ($1,$2,$3,0,current_date - 1)`, [id, loc, p]);
  for (let i = 1; i <= b.tables; i++) await q.query('insert into tables(business_id, location_id, label, token) values ($1,$2,$3,$4)', [id, loc, String(i), newToken()]);
  await q.query(`insert into users(business_id, name, email, pw_hash, role) values ($1,$2,$3,$4,'owner')`, [id, b.ownerName, email, await hashSecret(b.ownerPassword)]);
  await log(q, id, u.id, 'business.created', { name: b.name });
  return { id };
}));
on('PATCH', 'platform/businesses/:id', asPlatform(async (q, u, c) => {
  const b = z.object({ graceDays: z.number().int().min(0).max(60).default(0), status: z.enum(['trial', 'active', 'suspended']).optional(), planId: text(30).optional(), aiCapCents: z.number().int().min(0).max(100_000).refine(n => n === 0 || n >= 100, 'Use 0 to turn AI help off, or at least $1.').optional() }).parse(c.body);
  if (b.planId) {
    const p = (await q.query('select name, max_tables, (select count(*) from tables where business_id = $2 and active) as used from plans where id = $1', [b.planId, c.p[0]])).rows[0];
    if (!p) throw notFound('That plan');
    if (p.used > p.max_tables) throw new AppError('PLAN_LIMIT', `This restaurant has ${p.used} tables. The ${p.name} plan allows ${p.max_tables}.`, 409);
  }
  const r = await q.query(`update businesses set status = coalesce($2, status), plan_id = coalesce($3, plan_id), ai_cap_cents = coalesce($4, ai_cap_cents),
    order_until = case when $2 = 'suspended' then case when $5 > 0 then (now() at time zone 'Asia/Karachi')::date + $5 end when $2 is null then order_until end where id = $1 returning id`, [c.p[0], b.status ?? null, b.planId ?? null, b.aiCapCents ?? null, b.graceDays]);
  if (!r.rows[0]) throw notFound('That restaurant');
  await log(q, c.p[0], u.id, 'business.updated', b);
  await notify(q, c.p[0]);
  return { ok: true };
}));
on('POST', 'platform/businesses/:id/payments', asPlatform(async (q, u, c) => {
  const b = z.object({ amount: minor.min(1), method: z.enum(['bank', 'wallet', 'cash']), note: text(200).default(''), months: z.number().int().min(1).max(36).default(1) }).parse(c.body);
  // A payment extends the current period, or starts today when the old one has ended. It also ends a trial or a suspension.
  const r = (await q.query(
    `update businesses set paid_until = (greatest(coalesce(paid_until, trial_ends), (now() at time zone 'Asia/Karachi')::date) + make_interval(months => $2::int))::date, status = 'active', order_until = null where id = $1 returning paid_until`, [c.p[0], b.months])).rows[0];
  if (!r) throw notFound('That restaurant');
  await q.query('insert into subscription_payments(business_id, amount_minor, method, note, recorded_by, months, covers_to) values ($1,$2,$3,$4,$5,$6,$7)', [c.p[0], b.amount, b.method, b.note, u.id, b.months, r.paid_until]);
  await notify(q, c.p[0]);
  await log(q, c.p[0], u.id, 'subscription.payment', { amount: b.amount, method: b.method, months: b.months });
  return { ok: true, paidUntil: r.paid_until };
}));

/* ---------- Dispatch ---------- */
export async function dispatch(req: Request, parts: string[]): Promise<Response> {
  const requestId = newToken(6), path = parts.join('/');
  const fail = (code: string, message: string, status: number, details?: unknown) => Response.json({ error: { code, message, details, requestId } }, { status });
  try {
    if (path === 'health') { await adminTx(q => q.query('select 1')); return Response.json({ ok: true }); }
    // For a monitor outside the worker: it answers 503 when reminders have stopped.
    if (path === 'health/worker') { const s = await workerAge(); return Response.json({ ok: s !== null && s <= 120 }, { status: s !== null && s <= 120 ? 200 : 503 }); }
    if (path === 'live' && req.method === 'GET') {
      const staff = new URL(req.url).searchParams.get('as') === 'staff';
      let who: { businessId: string | null } | null = staff ? await currentUser() : await currentGuest();
      if (staff && who && !who.businessId) who = await currentSupport((who as { id: string } & typeof who).id);
      if (!who?.businessId) return fail('SIGN_IN', 'Please sign in.', 401);
      return new Response(liveStream(who.businessId, staff ? undefined : (who as unknown as Guest).seatingId, req.signal), { headers: { 'content-type': 'text/event-stream', 'cache-control': 'no-store, no-transform' } });
    }
    let body: unknown = {}, raw = '';
    if (req.method !== 'GET') {
      // Blocks other websites from using a signed-in browser.
      const origin = req.headers.get('origin');
      if (origin && new URL(origin).host !== req.headers.get('host')) return fail('BAD_ORIGIN', 'This request came from another site.', 403);
      if (!req.headers.get('content-type')?.startsWith('application/json')) return fail('BAD_REQUEST', 'Expected JSON.', 415);
      raw = await req.text();
      if (raw.length > (path === 'admin/menu-file' || path === 'admin/translations' ? 900_000 : 100_000)) return fail('TOO_LARGE', 'That request is too large.', 413);
      body = raw ? JSON.parse(raw) : {};
    }
    for (const r of routes) {
      const m = r.method === req.method && r.path.exec(path);
      if (m) {
        const ip = req.headers.get('x-forwarded-for')?.split(',')[0] ?? 'local';
        return Response.json(await r.run({ req, p: m.slice(1), body, raw, url: new URL(req.url), ip }), { headers: { 'cache-control': 'no-store' } });
      }
    }
    return fail('NOT_FOUND', 'Unknown address.', 404);
  } catch (e) {
    if (e instanceof AppError) return fail(e.code, e.message, e.status, e.details);
    if (e instanceof z.ZodError) return fail('INVALID', e.issues[0]?.message ?? 'Please check the form.', 400, e.issues.map(i => i.path.join('.')));
    if (e instanceof SyntaxError) return fail('BAD_REQUEST', 'That request could not be read.', 400);
    console.error(requestId, path, e instanceof Error ? e.message : 'unknown error');
    return fail('SERVER_ERROR', 'Something went wrong. Please try again.', 500);
  }
}
