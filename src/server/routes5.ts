// Stage 5 routes: bring a friend, reports, languages, menu import, setup guide, guest data, plans and costs.
import { z } from 'zod';
import { adminTx, tenantTx } from './db';
import { AppError, notFound } from './errors';
import { currentGuest, currentUser, currentWallet, endOtherSessions } from './auth';
import { checkSecret, hashSecret } from './crypto';
import { limit } from './limit';
import { audit, notify } from './orders';
import { acceptInvitation, confirmReferral, showInvitation } from './referrals';
import { billRows, report } from './reports';
import { progress, saveTranslations, translationRows } from './translate';
import { importMenu, MENU_COLUMNS } from './menu-import';
import { exportGuest, forgetGuest } from './guest-data';
import { addSampleHistory } from './sample';
import { isPractice } from './vault';
import { table, toCsv } from '../lib/csv';
import { LANGUAGES } from '../lib/i18n';
import { PRICES, VOLUMES } from '../lib/costs';
import type { Kit } from './routes';

const uuid = z.uuid(), int = (min: number, max: number) => z.number().int().min(min).max(max);
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(d => !Number.isNaN(Date.parse(d)) && new Date(d).toISOString().startsWith(d), 'Please check the date.');
const csv = z.string().min(1, 'The file is empty.').max(400_000, 'The file is too large.');
export const SETUP_STEPS = ['tax', 'qr', 'hidden'] as const;

export function register({ on, asStaff, asPlatform, log, SERVICE, BOSS }: Kit) {
  /* ---------- Bring a friend ---------- */
  on('GET', 'invitations/:code', async c => {
    limit(`invite:${c.ip}`, 40, 300);
    return adminTx(q => showInvitation(q, c.p[0]));
  });
  on('POST', 'invitations/accept', async c => {
    const g = await currentGuest();
    if (!g) throw new AppError('SCAN_AGAIN', 'Please scan the QR code on your table.', 401);
    limit(`invite-use:${g.id}`, 12, 300);
    const { code } = z.object({ code: z.string().min(4).max(40) }).parse(c.body), w = await currentWallet(g.businessId);
    if (!w) throw new AppError('WALLET_NEEDED', 'Please verify your number first.', 401);
    return tenantTx(g.businessId, q => acceptInvitation(q, g.businessId, g.seatingId, w.guestId, code));
  });
  on('POST', 'staff/referrals/:id/confirm', asStaff(SERVICE, async (q, u, c) => {
    await confirmReferral(q, u, z.object({ seatingId: uuid }).parse(c.body).seatingId, c.p[0]);
    return { ok: true };
  }));

  /* ---------- Reports ---------- */
  on('GET', 'admin/reports', asStaff(BOSS, (q, _u, c) => {
    const d = (k: string) => { const v = c.url.searchParams.get(k); return v ? date.parse(v) : null; };
    return report(q, d('from'), d('to'));
  }));
  on('POST', 'admin/reports/bills', asStaff(BOSS, async (q, u, c) => {
    const b = z.object({ from: date, to: date }).refine(x => x.from <= x.to && Date.parse(x.to) - Date.parse(x.from) <= 366 * 86400_000, 'Choose at most one year.').parse(c.body);
    const rows = await billRows(q, b.from, b.to);
    await audit(q, u, 'report.downloaded', { name: `${b.from} to ${b.to}` });
    return { csv: toCsv(rows), name: `bills-${b.from}-to-${b.to}.csv` };
  }));

  /* ---------- Languages ---------- */
  on('GET', 'admin/translations', asStaff(BOSS, async (q, _u, c) => {
    const lang = z.string().refine(l => l in LANGUAGES && l !== 'en', 'Unknown language').parse(c.url.searchParams.get('lang')), rows = await translationRows(q, lang);
    const file = [['type', 'id', 'english', 'translation', 'english_description', 'description'], ...rows.map(r => [r.kind, r.id, r.en, r.text, r.enDesc, r.desc])];
    return { lang, rows, progress: progress(rows), csv: toCsv(file), name: `translation-${lang}.csv` };
  }));
  on('POST', 'admin/translations', asStaff(BOSS, (q, u, c) => {
    const b = z.object({ lang: z.string(), approved: z.boolean(), apply: z.boolean(), csv: csv.optional(), rows: z.array(z.object({ id: z.string().max(60), text: z.string().max(1000), desc: z.string().max(1000).optional() })).max(2000).optional() }).parse(c.body);
    let changes = b.rows ?? [];
    if (b.csv !== undefined) {
      const t = table(b.csv);
      if (!t.length || !('id' in t[0].cells) || !('translation' in t[0].cells)) throw new AppError('INVALID', 'The file needs the columns “id” and “translation”. Download the file here first, fill it in and upload it again.');
      changes = t.map(r => ({ id: r.cells.id, text: r.cells.translation, desc: r.cells.description ?? '', line: r.line }));
    }
    return saveTranslations(q, u, b.lang, changes, b);
  }));

  /* ---------- Menu import and setup guide ---------- */
  on('GET', 'admin/menu-file', asStaff(BOSS, async q => {
    const rows = (await q.query(
      `select c.name as category, c.kind, d.name, (select name from translations t where t.entity_id = d.id and t.lang = 'ur') as ur, d.description, d.price_minor, d.emoji, d.tags, d.allergens, d.cross_contact, d.free_from
       from dishes d join categories c on c.id = d.category_id where not d.archived order by c.sort, c.name, d.sort, d.name`)).rows;
    const lines = rows.length ? rows.map(r => [r.category, r.kind, r.name, r.ur ?? '', r.description, r.price_minor / 100, r.emoji, r.tags.join(', '), r.allergens.join(', '), r.cross_contact.join(', '), r.free_from.join(', ')])
      : [['Starters', 'starter', 'Example: Chicken Samosa', '', 'Crisp pastry with chicken.', 250, '🥟', 'chicken, popular', 'gluten', 'nuts', '']];
    return { csv: toCsv([MENU_COLUMNS, ...lines]), name: 'menu.csv' };
  }));
  on('POST', 'admin/menu-file', asStaff(BOSS, (q, u, c) => { const b = z.object({ csv, apply: z.boolean() }).parse(c.body); return importMenu(q, u, b.csv, b.apply); }));
  on('POST', 'admin/setup', asStaff(BOSS, async (q, _u, c) => {
    const b = z.object({ step: z.enum(SETUP_STEPS), done: z.boolean() }).parse(c.body);
    await q.query(`update locations set setup_done = case when $2 then array_append(array_remove(setup_done, $1), $1) else array_remove(setup_done, $1) end`, [b.step, b.done]);
    return { ok: true };
  }));
  on('POST', 'admin/sample-history', asStaff(BOSS, async (q, u) => {
    if (!isPractice()) throw new AppError('NOT_FOUND', 'Unknown address.', 404);
    const r = await addSampleHistory(q, u.businessId);
    await notify(q, u.businessId);
    return r;
  }));

  /* ---------- Guest data requests ---------- */
  on('POST', 'admin/guests/:id/data', asStaff(BOSS, (q, u, c) => exportGuest(q, u, c.p[0])));
  on('POST', 'admin/guests/:id/delete', asStaff(BOSS, async (q, u, c) => { await forgetGuest(q, u, c.p[0]); return { ok: true }; }));

  on('POST', 'me/password', async c => {
    const u = await currentUser();
    if (!u) throw new AppError('SIGN_IN', 'Please sign in.', 401);
    limit(`password:${u.id}`, 6, 900);
    const b = z.object({ current: z.string().max(200), next: z.string().min(10, 'The new password needs at least 10 characters.').max(200) }).parse(c.body);
    await adminTx(async q => {
      const now = (await q.query('select pw_hash from users where id = $1 for update', [u.id])).rows[0].pw_hash;
      if (!now || !(await checkSecret(b.current, now))) throw new AppError('WRONG_PASSWORD', 'The current password is not right.', 400);
      await q.query('update users set pw_hash = $2 where id = $1', [u.id, await hashSecret(b.next)]);
      await endOtherSessions(q, u.id);
      await q.query('insert into audit_log(business_id, user_id, action) values ($1,$2,$3)', [u.businessId, u.id, 'password.changed']);
    });
    return { ok: true };
  });

  /* ---------- Platform operator ---------- */
  on('PATCH', 'platform/plans/:plan', asPlatform(async (q, u, c) => {
    const b = z.object({ price: int(0, 100_000_000), maxTables: int(1, 1000) }).parse(c.body);
    if (!(await q.query('update plans set price_minor = $2, max_tables = $3 where id = $1 returning id', [c.p[0], b.price, b.maxTables])).rows[0]) throw notFound('That plan');
    await log(q, null, u.id, 'plan.changed', { name: c.p[0], ...b });
    return { ok: true };
  }));
  on('PATCH', 'platform/costs', asPlatform(async (q, _u, c) => {
    const amount = z.number().min(0).max(100_000_000).optional(), keys = (k: string[]) => z.object(Object.fromEntries(k.map(x => [x, amount])));
    const b = z.object({ prices: keys([...Object.keys(PRICES), 'subscription', 'setup']), volumes: keys(Object.keys(VOLUMES)), retry: z.number().min(0).max(100) }).parse(c.body);
    await q.query('insert into platform_settings(id, costs) values (1, $1) on conflict (id) do update set costs = excluded.costs', [JSON.stringify(b)]);
    return { ok: true };
  }));
  on('POST', 'platform/businesses/:id/support', asPlatform(async (q, u, c) => {
    const b = z.object({ reason: z.string().trim().min(5, 'Please say why you need to look.').max(200), minutes: int(5, 120).default(30) }).parse(c.body);
    if (!(await q.query('select 1 from businesses where id = $1', [c.p[0]])).rowCount) throw notFound('That restaurant');
    await q.query('update support_access set ended_at = now() where user_id = $1 and ended_at is null', [u.id]);
    await q.query('insert into support_access(business_id, user_id, reason, expires_at) values ($1,$2,$3, now() + make_interval(mins => $4::int))', [c.p[0], u.id, b.reason, b.minutes]);
    await log(q, c.p[0], u.id, 'support.started', { name: `${b.reason} (${b.minutes} minutes, looking only)` });
    return { ok: true };
  }));
  on('POST', 'platform/support/end', asPlatform(async (q, u) => {
    const r = (await q.query('update support_access set ended_at = now() where user_id = $1 and ended_at is null and expires_at > now() returning business_id', [u.id])).rows;
    for (const x of r) await log(q, x.business_id, u.id, 'support.ended', {});
    return { ok: true };
  }));
  // Counts and costs only. The operator sees no guest, dish or order details here.
  on('GET', 'platform/businesses/:id/usage', asPlatform(async (q, _u, c) => ({
    months: (await q.query(
      `select to_char(m, 'YYYY-MM') as month,
         (select count(*) from guest_sessions x where x.business_id = $1 and x.created_at >= m and x.created_at < m + interval '1 month') as scans,
         (select count(*) from orders x where x.business_id = $1 and x.status not in ('rejected','cancelled') and x.created_at >= m and x.created_at < m + interval '1 month') as orders,
         (select count(*) from guests x where x.business_id = $1 and x.created_at >= m and x.created_at < m + interval '1 month') as joined,
         (select count(*) from deliveries x where x.business_id = $1 and x.status <> 'failed' and x.sent_at >= m and x.sent_at < m + interval '1 month') as messages,
         (select coalesce(sum(cost_minor), 0) from deliveries x where x.business_id = $1 and x.status <> 'failed' and x.sent_at >= m and x.sent_at < m + interval '1 month') as "messageCost",
         coalesce((select questions from ai_usage a where a.business_id = $1 and to_char(a.month, 'YYYY-MM') = to_char(m, 'YYYY-MM')), 0) as "aiQuestions",
         coalesce((select cost_micro from ai_usage a where a.business_id = $1 and to_char(a.month, 'YYYY-MM') = to_char(m, 'YYYY-MM')), 0)::float8 / 10000 as "aiCents"
       from (select (date_trunc('month', now() at time zone 'Asia/Karachi') - make_interval(months => n)) at time zone 'Asia/Karachi' as m from generate_series(0, 5) n) x order by m desc`, [c.p[0]])).rows,
    payments: (await q.query('select id, amount_minor as amount, method, note, months, covers_to as "coversTo", created_at as "at" from subscription_payments where business_id = $1 order by created_at desc limit 50', [c.p[0]])).rows,
  })));
}
