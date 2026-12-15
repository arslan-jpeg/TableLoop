// Stage 2 routes: verification, wallet, points, feedback and demo tools.
import { z } from 'zod';
import { tenantTx } from './db';
import { AppError, notFound } from './errors';
import { currentGuest, currentUser, currentWallet, dropWallet, setCookie, walletCookie } from './auth';
import { limit } from './limit';
import { audit, notify } from './orders';
import { claimWelcome, confirmVerification, getWallet, holdBenefit, holdByCode, loyaltySettings, releaseHold, setConsent, startVerification } from './loyalty';
import { isPractice } from './vault';
import { moveDemoClock } from './worker';
import { LANGUAGES } from '../lib/i18n';
import type { Kit } from './routes';

const uuid = z.uuid(), int = (min: number, max: number) => z.number().int().min(min).max(max);
const DAYS = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

export function register({ on, asStaff, asGuest, SERVICE, BOSS }: Kit) {
  const lang = (u: URL) => { const l = u.searchParams.get('lang') ?? 'en'; return l in LANGUAGES ? l : 'en'; };
  const needWallet = async (businessId: string) => {
    const w = await currentWallet(businessId);
    if (!w) throw new AppError('WALLET_NEEDED', 'Please verify your number to open your rewards.', 401);
    return w;
  };

  /* ---------- Guests ---------- */
  on('GET', 'offer', asGuest(async (q, g) => {
    const s = await loyaltySettings(q, g.businessId);
    return { welcomeOn: s.welcome_on, cap: s.welcome_cap_minor, days: Math.floor(s.welcome_hours / 24), emailClaims: s.email_claims, pointsOn: s.points_on, perVisit: s.points_per_visit, signedIn: !!(await currentWallet(g.businessId)), practice: isPractice() };
  }));
  on('POST', 'verify/start', asGuest((q, g, c) => {
    limit(`otp:${c.ip}`, 30, 900);
    const b = z.object({ kind: z.enum(['phone', 'email']), value: z.string().max(200) }).parse(c.body);
    return startVerification(q, g, b.kind, b.value);
  }));
  on('POST', 'verify/confirm', async c => {
    const g = await currentGuest();
    if (!g) throw new AppError('SCAN_AGAIN', 'Please scan the QR code on your table.', 401);
    const b = z.object({
      id: uuid, code: z.string().regex(/^\d{6}$/, 'Enter the 6-digit code.'), firstName: z.string().trim().min(1, 'Please enter your first name.').max(40),
      birthday: z.object({ month: int(1, 12), day: int(1, 31) }).refine(d => d.day <= DAYS[d.month - 1], 'Please check your birthday.').nullable().default(null),
      whatsapp: z.boolean().default(false), email: z.boolean().default(false), lang: z.string().refine(l => l in LANGUAGES).default('en'),
    }).parse(c.body);
    const w = await currentWallet(g.businessId);
    const r = await tenantTx(g.businessId, q => confirmVerification(q, g, b.id, b.code, b, w?.guestId ?? null));
    if (!r.ok) throw r.error;
    await setCookie(walletCookie(g.businessId), r.token, 90);
    return { isNew: r.isNew };
  });
  on('POST', 'claims', asGuest(async (q, g) => claimWelcome(q, g.businessId, (await needWallet(g.businessId)).guestId, g.seatingId)));
  on('GET', 'wallet', async c => {
    const r = c.url.searchParams.get('r'), g = r ? null : await currentGuest(), businessId = r ? uuid.parse(r) : g?.businessId;
    if (!businessId) throw new AppError('SCAN_AGAIN', 'Please scan the QR code on your table.', 401);
    const w = await needWallet(businessId);
    return tenantTx(businessId, async q => ({ businessId, ...(await getWallet(q, businessId, w.guestId, g?.seatingId ?? null, lang(c.url))) }));
  });
  on('POST', 'wallet/sign-out', asGuest(async (q, g) => {
    const held = (await q.query(`select 1 from benefit_holds h join guest_sessions s on s.guest_id = h.guest_id where s.id = $1 and h.seating_id = $2 and h.status = 'held'`, [g.id, g.seatingId])).rowCount;
    if (held) throw new AppError('IN_USE', 'Remove the reward from this bill before signing out.', 409);
    await q.query('update guest_sessions set guest_id = null where id = $1', [g.id]);
    await dropWallet(g.businessId);
    return { ok: true };
  }));
  on('PATCH', 'preferences', async c => {
    const b = z.object({ businessId: uuid, whatsapp: z.boolean(), email: z.boolean() }).parse(c.body), w = await needWallet(b.businessId);
    await tenantTx(b.businessId, q => setConsent(q, b.businessId, w.guestId, b));
    return { ok: true };
  });
  on('POST', 'benefits', asGuest(async (q, g, c) => {
    const b = z.union([z.object({ rewardId: uuid }), z.object({ itemId: uuid })]).parse(c.body);
    await holdBenefit(q, g.businessId, (await needWallet(g.businessId)).guestId, g.seatingId, b);
    return { ok: true };
  }));
  on('POST', 'benefits/:id/release', asGuest(async (q, g, c) => {
    await releaseHold(q, g.businessId, c.p[0], (await needWallet(g.businessId)).guestId);
    return { ok: true };
  }));
  on('GET', 'feedback', asGuest(async (q, g) => ({
    sent: !!(await q.query('select 1 from feedback where guest_session_id = $1', [g.id])).rowCount, reviewLink: !!(await loyaltySettings(q, g.businessId)).review_url,
  })));
  on('POST', 'feedback', asGuest(async (q, g, c) => {
    const b = z.object({ rating: int(1, 5), comment: z.string().trim().max(1000).default('') }).parse(c.body);
    await q.query('insert into feedback(business_id, seating_id, guest_session_id, rating, comment) values ($1,$2,$3,$4,$5) on conflict (guest_session_id) do update set rating = excluded.rating, comment = excluded.comment, handled = false',
      [g.businessId, g.seatingId, g.id, b.rating, b.comment]);
    return { ok: true };
  }));
  // The same link for everyone, whatever rating they gave.
  on('POST', 'review-clicks', asGuest(async (q, g) => {
    await q.query('insert into review_clicks(business_id, guest_session_id) values ($1,$2) on conflict do nothing', [g.businessId, g.id]);
    return { url: (await loyaltySettings(q, g.businessId)).review_url as string };
  }));

  /* ---------- Staff ---------- */
  on('POST', 'staff/rewards/reserve', asStaff(SERVICE, async (q, u, c) => {
    const b = z.object({ seatingId: uuid, code: z.string().min(4).max(40) }).parse(c.body);
    limit(`reward-code:${u.id}`, 20, 300);
    await holdByCode(q, u, b.seatingId, b.code);
    return { ok: true };
  }));
  on('POST', 'staff/benefits/:id/release', asStaff(SERVICE, async (q, u, c) => {
    await releaseHold(q, u.businessId, c.p[0]);
    await audit(q, u, 'reward.removed_from_bill', { id: c.p[0] });
    return { ok: true };
  }));

  /* ---------- Restaurant admin ---------- */
  on('GET', 'admin/loyalty', asStaff(BOSS, async (q, u) => {
    const s = await loyaltySettings(q, u.businessId);
    const one = async (sql: string) => (await q.query(sql)).rows[0];
    return {
      settings: { welcomeOn: s.welcome_on, cap: s.welcome_cap_minor, hours: s.welcome_hours, emailClaims: s.email_claims, pointsOn: s.points_on, perVisit: s.points_per_visit, bonus: s.welcome_bonus, reviewUrl: s.review_url, referralOn: s.referral_on, referralPercent: s.referral_percent, referralDays: s.referral_days },
      catalog: (await q.query('select i.id, i.dish_id as "dishId", d.name, i.points, i.daily_limit as "dailyLimit", i.active from points_catalog_items i join dishes d on d.id = i.dish_id where not d.archived order by i.points')).rows,
      guests: (await q.query(
        `select g.id, g.first_name as name, (select string_agg(masked, ', ' order by kind desc) from verified_contacts v where v.guest_id = g.id) as contact,
          (select count(*) from visits v where v.guest_id = g.id and v.completed_at is not null and v.refunded_at is null) as visits, (select max(local_date) from visits v where v.guest_id = g.id) as last,
          coalesce((select sum(points) from loyalty_entries l where l.guest_id = g.id), 0)::int as points,
          (select case when r.status <> 'redeemed' and r.expires_at <= app_now() then 'expired' else r.status end from rewards r where r.guest_id = g.id and r.kind = 'welcome') as reward
         from guests g where g.deleted_at is null order by g.created_at desc limit 200`)).rows,
      feedback: (await q.query('select f.id, f.rating, f.comment, f.handled, f.created_at as "at", t.label as "table" from feedback f join seatings s on s.id = f.seating_id join tables t on t.id = s.table_id order by f.handled, f.created_at desc limit 100')).rows,
      numbers: await one(
        `select (select count(*) from rewards where kind = 'welcome') as issued, (select count(*) from rewards where kind = 'welcome' and status = 'redeemed') as redeemed,
          (select count(*) from rewards where kind = 'welcome' and status <> 'redeemed' and expires_at <= app_now()) as expired,
          (select count(distinct guest_id) from visits where completed_at is not null and refunded_at is null) as visitors,
          (select count(*) from (select guest_id from visits where completed_at is not null and refunded_at is null group by 1 having count(*) > 1) x) as returned,
          (select coalesce(sum(amount_minor), 0) from benefit_holds where status = 'committed') as discounts, (select count(*) from review_clicks) as clicks`),
      practice: isPractice() ? {
        today: (await one('select app_today() as d')).d, offset: (await one('select clock_offset_min as m from locations limit 1')).m,
        inbox: (await q.query('select id, channel, masked, body, created_at as "at", delivery_id as "deliveryId" from mock_messages order by id desc limit 30')).rows,
      } : null,
    };
  }));
  on('PATCH', 'admin/loyalty', asStaff(BOSS, async (q, u, c) => {
    const b = z.object({
      welcomeOn: z.boolean(), cap: int(100, 100_000_000), hours: int(24, 2160), emailClaims: z.boolean(), pointsOn: z.boolean(), perVisit: int(0, 10000), bonus: int(0, 10000),
      reviewUrl: z.union([z.literal(''), z.url({ protocol: /^https$/, error: 'The review link must start with https://' })]),
      referralOn: z.boolean().optional(), referralPercent: int(1, 50).optional(), referralDays: int(1, 365).optional(),
    }).parse(c.body);
    await loyaltySettings(q, u.businessId);
    await q.query('update loyalty_settings set welcome_on=$1, welcome_cap_minor=$2, welcome_hours=$3, email_claims=$4, points_on=$5, points_per_visit=$6, welcome_bonus=$7, review_url=$8, referral_on=coalesce($9, referral_on), referral_percent=coalesce($10, referral_percent), referral_days=coalesce($11, referral_days)',
      [b.welcomeOn, b.cap, b.hours, b.emailClaims, b.pointsOn, b.perVisit, b.bonus, b.reviewUrl, b.referralOn ?? null, b.referralPercent ?? null, b.referralDays ?? null]);
    await audit(q, u, 'loyalty.settings_saved', b);
    return { ok: true };
  }));
  on('POST', 'admin/catalog', asStaff(BOSS, async (q, u, c) => {
    const b = z.object({ dishId: uuid, points: int(1, 1_000_000), dailyLimit: int(1, 10000).nullable().default(null), active: z.boolean().default(true) }).parse(c.body);
    const d = (await q.query('select name from dishes where id = $1 and not archived', [b.dishId])).rows[0];
    if (!d) throw notFound('That dish');
    // Existing holds and finished redemptions keep the cost they started with.
    await q.query('insert into points_catalog_items(business_id, dish_id, points, daily_limit, active) values ($1,$2,$3,$4,$5) on conflict (dish_id) do update set points = excluded.points, daily_limit = excluded.daily_limit, active = excluded.active',
      [u.businessId, b.dishId, b.points, b.dailyLimit, b.active]);
    await audit(q, u, 'points.item_saved', { name: d.name, points: b.points, active: b.active });
    return { ok: true };
  }));
  on('PATCH', 'admin/categories/:id', asStaff(BOSS, async (q, u, c) => {
    const b = z.object({ kind: z.enum(['starter', 'main', 'other']) }).parse(c.body);
    const r = await q.query('update categories set kind = $2 where id = $1 returning name', [c.p[0], b.kind]);
    if (!r.rows[0]) throw notFound('That category');
    await audit(q, u, 'category.reward_type', { name: r.rows[0].name, kind: b.kind });
    return { ok: true };
  }));
  on('POST', 'admin/guests/:id/points', asStaff(BOSS, async (q, u, c) => {
    const b = z.object({ points: int(-10000, 10000).refine(n => n !== 0, 'Enter a number of points.'), reason: z.string().trim().min(3, 'Please give a reason.').max(200) }).parse(c.body);
    const g = (await q.query('select first_name from guests where id = $1 and deleted_at is null for update', [c.p[0]])).rows[0];
    if (!g) throw notFound('That guest');
    const have = (await q.query(`select (coalesce((select sum(points) from loyalty_entries where guest_id = $1), 0) - coalesce((select sum(points) from benefit_holds where guest_id = $1 and status = 'held'), 0))::int as n`, [c.p[0]])).rows[0].n;
    if (b.points < 0 && have + b.points < 0) throw new AppError('NOT_ENOUGH_POINTS', `${g.first_name} has only ${have} points available.`, 409);
    await q.query(`insert into loyalty_entries(business_id, guest_id, points, source, source_id, note, by_user) values ($1,$2,$3,'adjustment',gen_random_uuid(),$4,$5)`, [u.businessId, c.p[0], b.points, b.reason, u.id]);
    await audit(q, u, 'points.adjusted', { name: g.first_name, points: b.points, reason: b.reason });
    return { ok: true };
  }));
  on('POST', 'admin/feedback/:id/handled', asStaff(BOSS, async (q, _u, c) => {
    await q.query('update feedback set handled = true where id = $1', [c.p[0]]);
    return { ok: true };
  }));
  on('POST', 'admin/demo-clock', async c => {
    const u = await currentUser();
    if (!u?.businessId || !BOSS.includes(u.role)) throw new AppError('FORBIDDEN', 'Your role does not allow this.', 403);
    const businessId = u.businessId;
    if (!isPractice()) throw new AppError('NOT_FOUND', 'Unknown address.', 404);
    const b = z.object({ days: int(1, 60).nullable() }).parse(c.body); // null returns to today
    if (b.days) await moveDemoClock(businessId, b.days);
    await tenantTx(businessId, async q => { if (!b.days) await q.query('update locations set clock_offset_min = 0'); await notify(q, businessId); });
    return { ok: true };
  });
}
