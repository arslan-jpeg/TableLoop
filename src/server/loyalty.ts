import { timingSafeEqual } from 'node:crypto';
import type { Q } from './db';
import { AppError, notFound } from './errors';
import { audit, notify, type Actor } from './orders';
import { newToken, sha } from './crypto';
import { cleanCode, digest, newOtp, newRewardCode, normalizeContact, seal, unseal } from './vault';
import { sender } from './delivery';
import { emit, optOut } from './campaigns';
import { screenTexts } from './translate';
import { convertReferrals, issueInvitation, walletReferral } from './referrals';

export const CONSENT_WORDING = 'v1: I agree to receive offers from this restaurant. I can stop at any time.';

export async function loyaltySettings(q: Q, businessId: string) {
  const read = async () => (await q.query('select * from loyalty_settings where business_id = $1', [businessId])).rows[0];
  const s = await read();
  if (s) return s;
  await q.query('insert into loyalty_settings(business_id) values ($1) on conflict do nothing', [businessId]);
  return read();
}

/* ---------- Verified contacts ---------- */
type Session = { id: string; businessId: string; seatingId: string };
export async function startVerification(q: Q, g: Session, kind: 'phone' | 'email', raw: string) {
  const c = normalizeContact(kind, raw), lookup = digest('contact', `${g.businessId}:${kind}:${c.value}`);
  const recent = (await q.query(
    `select count(*) filter (where lookup = $1 and created_at > now() - interval '15 minutes') as contact, count(*) filter (where guest_session_id = $2) as device,
       count(*) filter (where created_at > now() - interval '1 day') as day from verification_attempts`, [lookup, g.id])).rows[0];
  if (recent.contact >= 3 || recent.device >= 6 || recent.day >= 500) throw new AppError('TOO_MANY', 'Too many codes were requested. Please wait 15 minutes or ask staff.', 429);
  const code = newOtp();
  const id = (await q.query(
    `insert into verification_attempts(business_id, guest_session_id, kind, lookup, value_enc, masked, code_hash, expires_at) values ($1,$2,$3,$4,$5,$6,$7, now() + interval '5 minutes') returning id`,
    [g.businessId, g.id, kind, lookup, seal(c.value), c.masked, ''])).rows[0].id as string;
  await q.query('update verification_attempts set code_hash = $2 where id = $1', [id, digest('otp', `${id}:${code}`)]);
  const b = (await q.query('select name from businesses')).rows[0].name;
  await sender().send(q, { businessId: g.businessId, channel: kind === 'phone' ? 'whatsapp' : 'email', kind: 'verification', to: c.value, masked: c.masked, body: `${code} is your ${b} code. It works for 5 minutes. Do not share it.` });
  return { id, masked: c.masked };
}

export type Profile = { firstName: string; birthday: { month: number; day: number } | null; whatsapp: boolean; email: boolean; lang?: string };
/** Returns WRONG_CODE as a value, not an error, so the failed try is saved. */
export async function confirmVerification(q: Q, g: Session, id: string, code: string, p: Profile, currentGuest: string | null) {
  const a = (await q.query('select *, expires_at > now() as fresh from verification_attempts where id = $1 and guest_session_id = $2 for update', [id, g.id])).rows[0];
  if (!a || a.used_at || !a.fresh || a.tries >= 5) return { ok: false as const, error: new AppError('CODE_EXPIRED', 'This code has expired. Please ask for a new one.', 409) };
  const got = Buffer.from(digest('otp', `${id}:${code}`)), want = Buffer.from(a.code_hash);
  if (got.length !== want.length || !timingSafeEqual(got, want)) {
    await q.query('update verification_attempts set tries = tries + 1 where id = $1', [id]);
    return { ok: false as const, error: new AppError('WRONG_CODE', 'That code is not right. Please check it.', 400) };
  }
  await q.query('update verification_attempts set used_at = now() where id = $1', [id]);
  await q.query('select pg_advisory_xact_lock(hashtextextended($1, 0))', [a.lookup]);
  const owner = (await q.query('select guest_id from verified_contacts where kind = $1 and lookup = $2', [a.kind, a.lookup])).rows[0]?.guest_id as string | undefined;
  if (owner && currentGuest && owner !== currentGuest) return { ok: false as const, error: new AppError('CONTACT_IN_USE', 'This contact belongs to another wallet. Please ask staff for help.', 409) };
  let guestId = owner ?? currentGuest;
  const isNew = !guestId;
  if (!guestId) guestId = (await q.query('insert into guests(business_id, first_name, birth_month, birth_day, lang) values ($1,$2,$3,$4,$5) returning id', [g.businessId, p.firstName, p.birthday?.month ?? null, p.birthday?.day ?? null, p.lang ?? 'en'])).rows[0].id as string;
  else if (p.lang) await q.query('update guests set lang = $2 where id = $1', [guestId, p.lang]);
  if (!owner) await q.query('insert into verified_contacts(business_id, guest_id, kind, lookup, value_enc, masked) values ($1,$2,$3,$4,$5,$6)', [g.businessId, guestId, a.kind, a.lookup, a.value_enc, a.masked]);
  // Permission counts only for a contact that has been verified. Signing in again never changes earlier choices.
  if (isNew) await setConsent(q, g.businessId, guestId, { whatsapp: p.whatsapp && a.kind === 'phone', email: p.email && a.kind === 'email' });
  await q.query('update guest_sessions set guest_id = $2 where id = $1', [g.id, guestId]);
  const token = newToken();
  await q.query(`insert into wallet_sessions(token_hash, business_id, guest_id, expires_at) values ($1,$2,$3, now() + interval '90 days')`, [sha(token), g.businessId, guestId]);
  return { ok: true as const, token, guestId, isNew };
}

const consents = async (q: Q, guestId: string) => {
  const r = (await q.query('select distinct on (channel) channel, granted from consent_events where guest_id = $1 order by channel, id desc', [guestId])).rows;
  return { whatsapp: !!r.find(x => x.channel === 'whatsapp')?.granted, email: !!r.find(x => x.channel === 'email')?.granted };
};
export async function setConsent(q: Q, businessId: string, guestId: string, want: { whatsapp: boolean; email: boolean }) {
  const have = await consents(q, guestId);
  const kinds = new Set((await q.query('select kind from verified_contacts where guest_id = $1', [guestId])).rows.map(r => r.kind));
  for (const ch of ['whatsapp', 'email'] as const) {
    if (want[ch] && !kinds.has(ch === 'whatsapp' ? 'phone' : 'email')) throw new AppError('NOT_VERIFIED', `Verify your ${ch === 'whatsapp' ? 'mobile number' : 'email'} first.`);
    if (have[ch] && !want[ch]) await optOut(q, businessId, guestId, ch, CONSENT_WORDING);
    else if (want[ch] !== have[ch]) await q.query('insert into consent_events(business_id, guest_id, channel, granted, wording) values ($1,$2,$3,$4,$5)', [businessId, guestId, ch, want[ch], CONSENT_WORDING]);
  }
}

/* ---------- Welcome reward ---------- */
export async function claimWelcome(q: Q, businessId: string, guestId: string, seatingId: string) {
  await q.query('select 1 from guests where id = $1 for update', [guestId]);
  // Claiming again always returns the first reward with its first deadline.
  if ((await q.query(`select 1 from rewards where guest_id = $1 and kind = 'welcome'`, [guestId])).rowCount) return { repeated: true };
  const s = await loyaltySettings(q, businessId);
  if (!s.welcome_on) throw new AppError('OFFER_OFF', 'This offer is not available right now.', 409);
  if (!s.email_claims && !(await q.query(`select 1 from verified_contacts where guest_id = $1 and kind = 'phone'`, [guestId])).rowCount)
    throw new AppError('PHONE_NEEDED', 'This offer needs a verified mobile number. You can also ask staff.', 409);
  if ((await q.query('select status from seatings where id = $1', [seatingId])).rows[0]?.status === 'closed') throw new AppError('SEATING_CLOSED', 'This table has been closed. Scan again on your next visit.', 409);
  const code = newRewardCode();
  const made = await q.query(
    `insert into rewards(business_id, guest_id, code_lookup, code_enc, cap_minor, claimed_seating_id, expires_at) values ($1,$2,$3,$4,$5,$6, app_now() + make_interval(hours => $7)) returning id`,
    [businessId, guestId, digest('reward', code), seal(code), s.welcome_cap_minor, seatingId, s.welcome_hours]);
  await emit(q, businessId, 'reward.issued', made.rows[0].id);
  return { repeated: false };
}

/* ---------- Wallet ---------- */
const balance = async (q: Q, guestId: string) => {
  const r = (await q.query(
    `select coalesce((select sum(points) from loyalty_entries where guest_id = $1), 0)::int as total, coalesce((select sum(points) from benefit_holds where guest_id = $1 and status = 'held'), 0)::int as held`, [guestId])).rows[0];
  return { total: r.total as number, available: (r.total - r.held) as number };
};

export async function getWallet(q: Q, businessId: string, guestId: string, seatingId: string | null, lang = 'en') {
  const s = await loyaltySettings(q, businessId);
  const g = (await q.query('select first_name, birth_month, birth_day from guests where id = $1 and deleted_at is null', [guestId])).rows[0];
  if (!g) throw notFound('That wallet');
  const r = (await q.query(
    `select r.*, r.expires_at <= app_now() as expired, app_today() > r.issued_on as later from rewards r where guest_id = $1 and kind = 'welcome'`, [guestId])).rows[0];
  const b = (await q.query(`select r.*, app_today() > g.joined_on as later from rewards r join guests g on g.id = r.guest_id where r.guest_id = $1 and r.kind = 'birthday' and r.status = 'active' and r.expires_at > app_now() order by r.expires_at limit 1`, [guestId])).rows[0];
  const holds = seatingId ? (await q.query(`select id, reward_id as "rewardId", item_id as "itemId", percent, amount_minor as amount, status from benefit_holds where guest_id = $1 and seating_id = $2 and status <> 'released'`, [guestId, seatingId])).rows : [];
  return {
    business: (await q.query('select name from businesses')).rows[0].name as string, firstName: g.first_name as string,
    timezone: (await q.query('select timezone from locations limit 1')).rows[0].timezone as string,
    birthday: g.birth_month ? { month: g.birth_month as number, day: g.birth_day as number } : null,
    contacts: (await q.query('select kind, masked from verified_contacts where guest_id = $1 order by kind desc', [guestId])).rows as { kind: string; masked: string }[],
    consent: await consents(q, guestId), pointsOn: s.points_on as boolean, perVisit: s.points_per_visit as number, points: await balance(q, guestId),
    reward: r ? {
      id: r.id as string, code: unseal(r.code_enc), cap: r.cap_minor as number, expiresAt: r.expires_at as Date, later: r.later as boolean,
      status: (r.status !== 'redeemed' && r.expired && !holds.some(h => h.rewardId === r.id) ? 'expired' : r.status) as 'pending' | 'active' | 'redeemed' | 'expired',
    } : null,
    birthdayGift: b ? { id: b.id as string, code: unseal(b.code_enc), cap: b.cap_minor as number, expiresAt: b.expires_at as Date, later: b.later as boolean } : null,
    catalog: s.points_on ? (await q.query(
      `select i.id, i.points, coalesce(t.name, d.name) as name, d.emoji, d.available from points_catalog_items i join dishes d on d.id = i.dish_id left join translations t on t.entity_id = d.id and t.lang = $1 and t.approved
       where i.active and not d.archived order by i.points`, [lang])).rows as { id: string; points: number; name: string; emoji: string; available: boolean }[] : [],
    history: (await q.query('select id, points, source, note, created_at as "at" from loyalty_entries where guest_id = $1 order by id desc limit 20', [guestId])).rows as { id: number; points: number; source: string; note: string; at: string }[],
    holds: holds as { id: string; rewardId: string | null; itemId: string | null; percent: number | null; amount: number; status: string }[],
    texts: await screenTexts(q, lang), ...(await walletReferral(q, guestId)),
  };
}

/* ---------- Using a reward or points ---------- */
export async function holdBenefit(q: Q, businessId: string, guestId: string, seatingId: string, what: { rewardId?: string; itemId?: string }) {
  const seat = (await q.query('select status, local_date from seatings where id = $1 for update', [seatingId])).rows[0];
  if (!seat || seat.status === 'closed') throw new AppError('SEATING_CLOSED', 'This table has been closed.', 409);
  await q.query('select 1 from guests where id = $1 for update', [guestId]);
  if ((await q.query(`select 1 from benefit_holds where guest_id = $1 and seating_id = $2 and status <> 'released'`, [guestId, seatingId])).rowCount)
    throw new AppError('ONE_AT_A_TIME', 'Only one reward can be used on each visit. Remove the other one first.', 409);
  if (what.rewardId) {
    const r = (await q.query('select *, expires_at <= app_now() as expired from rewards where id = $1 and guest_id = $2 for update', [what.rewardId, guestId])).rows[0];
    if (!r) throw notFound('That reward');
    if (r.status === 'redeemed') throw new AppError('ALREADY_REDEEMED', 'This reward has already been used.', 409);
    if (r.expired) throw new AppError('REWARD_EXPIRED', 'This reward has expired.', 409);
    if (r.kind === 'birthday') {
      if ((await q.query('select joined_on >= $2::date as early from guests where id = $1', [guestId, seat.local_date])).rows[0].early) throw new AppError('NOT_YET', 'This gift can be used from your next visit.', 409);
    } else if (r.status === 'pending' || seat.local_date <= r.issued_on || r.claimed_seating_id === seatingId) throw new AppError('NOT_YET', 'This reward is for your next visit, after today’s bill is paid.', 409);
    if ((await q.query(`select 1 from benefit_holds where reward_id = $1 and status <> 'released'`, [r.id])).rowCount) throw new AppError('IN_USE', 'This reward is already in use at another table.', 409);
    await q.query('insert into benefit_holds(business_id, guest_id, seating_id, reward_id, cap_minor) values ($1,$2,$3,$4,$5)', [businessId, guestId, seatingId, r.id, r.cap_minor]);
  } else {
    const s = await loyaltySettings(q, businessId);
    const i = (await q.query(`select i.* from points_catalog_items i join dishes d on d.id = i.dish_id where i.id = $1 and i.active and not d.archived for update of i`, [what.itemId])).rows[0];
    if (!i || !s.points_on) throw new AppError('OFFER_OFF', 'This item is no longer offered for points.', 409);
    if ((await balance(q, guestId)).available < i.points) throw new AppError('NOT_ENOUGH_POINTS', 'You do not have enough points for this yet.', 409);
    if (i.daily_limit && (await q.query(`select count(*) as n from benefit_holds where item_id = $1 and local_date = app_today() and status <> 'released'`, [i.id])).rows[0].n >= i.daily_limit)
      throw new AppError('DAILY_LIMIT', 'This item has reached today’s limit. Please try another day.', 409);
    await q.query('insert into benefit_holds(business_id, guest_id, seating_id, item_id, dish_id, points) values ($1,$2,$3,$4,$5,$6)', [businessId, guestId, seatingId, i.id, i.dish_id, i.points]);
  }
  await refreshBenefits(q, seatingId);
  await notify(q, businessId, seatingId);
}

export async function holdByCode(q: Q, u: Actor, seatingId: string, code: string) {
  const r = (await q.query('select id, guest_id from rewards where code_lookup = $1', [digest('reward', cleanCode(code))])).rows[0];
  if (!r) throw new AppError('WRONG_CODE', 'No reward has this code. Please check it.', 404);
  await holdBenefit(q, u.businessId, r.guest_id, seatingId, { rewardId: r.id });
  await audit(q, u, 'reward.added_by_staff', { id: r.id });
}

export async function releaseHold(q: Q, businessId: string, holdId: string, guestId?: string) {
  const ref = (await q.query('select seating_id, invitation_id from benefit_holds where id = $1 and ($2::uuid is null or guest_id = $2)', [holdId, guestId ?? null])).rows[0];
  if (!ref) throw notFound('That reward');
  await q.query('select 1 from seatings where id = $1 for update', [ref.seating_id]);
  const r = await q.query(`update benefit_holds set status = 'released', line_id = null where status = 'held' and (id = $1 or invitation_id = $2) returning id, amount_minor`, [holdId, ref.invitation_id]); // a friend offer needs both people
  if (!r.rows.some(x => x.id === holdId)) throw new AppError('ALREADY_REDEEMED', 'This reward has already been used.', 409);
  if (r.rows.some(x => x.amount_minor > 0)) await q.query(`delete from checks where seating_id = $1 and status = 'open'`, [ref.seating_id]);
  await refreshBenefits(q, ref.seating_id);
  await notify(q, businessId, ref.seating_id);
}

/** Matches each held reward to a dish on the bill. Call with the seating locked whenever billable dishes change. */
export async function refreshBenefits(q: Q, seatingId: string) {
  const holds = (await q.query(`select h.*, r.kind as reward from benefit_holds h left join rewards r on r.id = h.reward_id where h.seating_id = $1 and h.status <> 'released' order by (h.reward_id is not null), (h.invitation_id is not null), h.created_at, h.id`, [seatingId])).rows;
  if (!holds.some(h => h.status === 'held')) return;
  const lines = (await q.query(
    `select l.id, l.dish_id, l.qty, c.kind, g.guest_id as owner, 'dessert' = any(d.tags) as dessert, l.unit_minor - coalesce((select sum((x->>'price')::int) from jsonb_array_elements(l.options) x), 0)::int as base,
       exists (select 1 from check_allocations a join checks k on k.id = a.check_id where a.line_id = l.id and k.status <> 'open') as paid
     from order_lines l join orders o on o.id = l.order_id join dishes d on d.id = l.dish_id join categories c on c.id = d.category_id left join guest_sessions g on g.id = o.guest_session_id
     where o.seating_id = $1 and o.status not in ('submitted','rejected','cancelled') order by base, l.id`, [seatingId])).rows as { id: string; dish_id: string; qty: number; kind: string; owner: string | null; dessert: boolean; base: number; paid: boolean }[];
  const free = new Map(lines.map(l => [l.id, l.qty]));
  let mains = lines.filter(l => l.kind === 'main').reduce((s, l) => s + l.qty, 0);
  const take = (l: { id: string; kind: string }, welcome: boolean) => { free.set(l.id, free.get(l.id)! - 1); if (welcome || l.kind === 'main') mains--; };
  for (const h of holds.filter(x => x.status === 'committed')) { const l = lines.find(x => x.id === h.line_id); if (l) take(l, !!h.reward_id); }
  let changed = false;
  const put = async (h: any, l: { id: string } | undefined, amount: number) => {
    if ((l?.id ?? null) === h.line_id && amount === h.amount_minor) return;
    changed = true;
    await q.query('update benefit_holds set line_id = $2, amount_minor = $3 where id = $1', [h.id, l?.id ?? null, amount]);
  };
  const open = () => lines.filter(l => !l.paid && l.base > 0 && free.get(l.id)! > 0);
  const pairs = new Set<string>();
  for (const h of holds.filter(x => x.status === 'held')) {
    if (h.invitation_id) {
      if (pairs.has(h.invitation_id)) continue;
      pairs.add(h.invitation_id);
      // One main course each, the one they ordered themselves if possible. With only one main, nobody gets the discount.
      const both = holds.filter(x => x.invitation_id === h.invitation_id && x.status === 'held'), got = new Map<string, (typeof lines)[number]>();
      for (const own of [true, false]) for (const x of both) {
        const l = got.has(x.id) ? undefined : open().find(m => m.kind === 'main' && (!own || m.owner === x.guest_id));
        if (l) { got.set(x.id, l); take(l, false); }
      }
      if (got.size < both.length) { for (const l of got.values()) { free.set(l.id, free.get(l.id)! + 1); mains++; } got.clear(); }
      for (const x of both) { const l = got.get(x.id); await put(x, l, l ? Math.floor(l.base * x.percent / 100) : 0); }
      continue;
    }
    // Points buy one named dish. A reward takes the cheapest starter or dessert and needs its own paid main.
    const l = h.reward_id ? (mains > 0 ? open().find(x => (h.reward === 'birthday' ? x.dessert && x.kind !== 'main' : x.kind === 'starter')) : undefined) : open().find(x => x.dish_id === h.dish_id);
    if (l) take(l, !!h.reward_id);
    await put(h, l, l ? Math.min(l.base, h.cap_minor ?? l.base) : 0);
  }
  if (changed) await q.query(`delete from checks where seating_id = $1 and status = 'open'`, [seatingId]);
}

const enter = (q: Q, businessId: string, guestId: string, points: number, source: string, sourceId: string, note = '') => points === 0 ? Promise.resolve()
  : q.query('insert into loyalty_entries(business_id, guest_id, points, source, source_id, note) values ($1,$2,$3,$4,$5,$6) on conflict (source, source_id) do nothing', [businessId, guestId, points, source, sourceId, note]);

/** Runs inside the payment transaction, so a reward is used exactly when its bill is paid. */
export async function onCheckPaid(q: Q, businessId: string, seatingId: string, checkId: string, guestId: string | null, total: number) {
  const s = await loyaltySettings(q, businessId);
  const due = (await q.query(
    `select h.*, l.total_minor, d.name, (select kind from rewards r where r.id = h.reward_id) as reward from benefit_holds h join order_lines l on l.id = h.line_id join dishes d on d.id = l.dish_id
     where h.seating_id = $1 and h.status = 'held' and h.amount_minor > 0 and (exists (select 1 from check_allocations a where a.check_id = $2 and a.line_id = h.line_id)
       or l.total_minor = (select sum(x.amount_minor) from benefit_holds x where x.line_id = h.line_id and x.status <> 'released'))`, [seatingId, checkId])).rows;
  for (const h of due) {
    await q.query(`update benefit_holds set status = 'committed', check_id = $2 where id = $1`, [h.id, checkId]);
    if (h.reward_id) {
      const r = await q.query(`update rewards set status = 'redeemed' where id = $1 and status = 'active'`, [h.reward_id]);
      if (!r.rowCount) throw new AppError('ALREADY_REDEEMED', 'The reward on this bill is no longer valid. Remove it and settle again.', 409);
      if (h.reward === 'welcome') {
        await enter(q, businessId, h.guest_id, s.points_on ? s.welcome_bonus : 0, 'welcome_bonus', h.id);
        await issueInvitation(q, businessId, h.guest_id, h.reward_id);
        await emit(q, businessId, 'welcome.redeemed', h.reward_id);
      }
    } else if (h.item_id) await enter(q, businessId, h.guest_id, -h.points, 'spent', h.id, h.name);
  }
  if (guestId && total > 0) await q.query('insert into visits(business_id, guest_id, seating_id, check_id) values ($1,$2,$3,$4) on conflict (guest_id, seating_id) do nothing', [businessId, guestId, seatingId, checkId]);
  await convertReferrals(q, businessId, seatingId);
  await completeVisits(q, businessId, seatingId);
}

/** A visit counts once its bill is paid and all food is served. */
export async function completeVisits(q: Q, businessId: string, seatingId: string) {
  if ((await q.query(`select 1 from orders where seating_id = $1 and status in ('submitted','accepted','preparing','ready') limit 1`, [seatingId])).rowCount) return;
  const s = await loyaltySettings(q, businessId);
  const done = (await q.query('update visits set completed_at = app_now() where seating_id = $1 and completed_at is null and refunded_at is null returning id, guest_id', [seatingId])).rows;
  for (const v of done) {
    await enter(q, businessId, v.guest_id, s.points_on ? s.points_per_visit : 0, 'visit', v.id);
    await emit(q, businessId, 'visit.completed', v.id);
    await q.query(`update rewards set status = 'active', activated_by = $2 where guest_id = $1 and status = 'pending'`, [v.guest_id, v.id]);
  }
}

export async function onCheckRefunded(q: Q, u: Actor, checkId: string) {
  const visits = (await q.query('update visits set refunded_at = app_now() where check_id = $1 and refunded_at is null returning id, guest_id', [checkId])).rows;
  const undo = async (source: string, id: string) => {
    const e = (await q.query('select guest_id, points from loyalty_entries where source = $1 and source_id = $2', [source, id])).rows[0];
    if (e) await enter(q, u.businessId, e.guest_id, -e.points, `${source}_refund`, id);
  };
  for (const v of visits) {
    await undo('visit', v.id);
    await q.query(`update rewards set status = 'pending', activated_by = null where activated_by = $1 and status = 'active'`, [v.id]);
  }
  // Used rewards are never given back silently. A manager sees them in the history.
  for (const h of (await q.query(`select id, reward_id, invitation_id from benefit_holds where check_id = $1 and status = 'committed'`, [checkId])).rows) {
    if (h.invitation_id) await q.query(`update invitations set status = 'refunded' where id = $1 and status = 'converted'`, [h.invitation_id]);
    else if (h.reward_id) {
      await undo('welcome_bonus', h.id);
      await q.query(`update invitations set status = 'revoked' where source_reward_id = $1 and status = 'open'`, [h.reward_id]);
    } else await undo('spent', h.id);
    await audit(q, u, 'reward.review_after_refund', { id: h.id });
  }
}

/** Verified guests at this table, for choosing who earns the points. */
export const tableGuests = async (q: Q, seatingId: string) => (await q.query(
  `select g.id, g.first_name as name, min(s.label) as label, exists (select 1 from visits v where v.guest_id = g.id and v.seating_id = $1) as earned
   from guest_sessions s join guests g on g.id = s.guest_id where s.seating_id = $1 group by g.id order by min(s.created_at)`, [seatingId])).rows as { id: string; name: string; label: string; earned: boolean }[];
