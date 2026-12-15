// Bring a friend: one invitation after a used welcome reward, for one new guest, confirmed by staff and counted only when paid.
import type { Q } from './db';
import { AppError, notFound } from './errors';
import { audit, notify, type Actor } from './orders';
import { cleanCode, digest, newRewardCode, seal, unseal } from './vault';
import { loyaltySettings, refreshBenefits } from './loyalty';

const lookup = (code: string) => digest('invite', cleanCode(code));

export async function issueInvitation(q: Q, businessId: string, guestId: string, rewardId: string) {
  const s = await loyaltySettings(q, businessId);
  if (!s.referral_on) return;
  const code = newRewardCode();
  await q.query(
    `insert into invitations(business_id, inviter_id, source_reward_id, code_lookup, code_enc, percent, expires_at) values ($1,$2,$3,$4,$5,$6, app_now() + make_interval(days => $7)) on conflict (source_reward_id) do nothing`,
    [businessId, guestId, rewardId, lookup(code), seal(code), s.referral_percent, s.referral_days]);
}

/** What anyone holding the link may see. Uses the admin connection, because the restaurant is not known yet. */
export async function showInvitation(q: Q, code: string) {
  const i = (await q.query(
    `select i.business_id as "businessId", b.name as place, g.first_name as "from", i.percent, i.expires_at as "expiresAt", i.status, l.timezone, l.languages,
       i.expires_at <= now() + make_interval(mins => l.clock_offset_min) as expired
     from invitations i join businesses b on b.id = i.business_id join guests g on g.id = i.inviter_id
     cross join lateral (select * from locations l where l.business_id = b.id order by name limit 1) l where i.code_lookup = $1`, [lookup(code)])).rows[0];
  if (!i) throw new AppError('WRONG_CODE', 'This invitation was not found. Please check the code.', 404);
  const { status, expired, ...rest } = i;
  return { ...rest, usable: status === 'open' && !expired } as { businessId: string; place: string; from: string; percent: number; expiresAt: Date; timezone: string; languages: string[]; usable: boolean };
}

/** The friend agrees at the table, after their own number is verified. */
export async function acceptInvitation(q: Q, businessId: string, seatingId: string, guestId: string, code: string) {
  if ((await q.query('select status from seatings where id = $1 for share', [seatingId])).rows[0]?.status === 'closed') throw new AppError('SEATING_CLOSED', 'This table has been closed.', 409);
  await q.query('select 1 from guests where id = $1 for update', [guestId]);
  const i = (await q.query('select *, expires_at <= app_now() as expired from invitations where code_lookup = $1 for update', [lookup(code)])).rows[0];
  if (!i) throw new AppError('WRONG_CODE', 'This invitation was not found at this restaurant. Please check the code.', 404);
  if (i.friend_id === guestId && i.status === 'accepted') return { ok: true };
  if (i.inviter_id === guestId) throw new AppError('OWN_INVITE', 'This is your own invitation. Share it with a friend.', 409);
  if (i.status !== 'open') throw new AppError('INVITE_USED', 'This invitation has already been used.', 409);
  if (i.expired) throw new AppError('INVITE_EXPIRED', 'This invitation has expired.', 409);
  if ((await q.query('select 1 from visits where guest_id = $1', [guestId])).rowCount) throw new AppError('NOT_NEW', 'This offer is for guests visiting for the first time.', 409);
  if ((await q.query('select 1 from invitations where friend_id = $1', [guestId])).rowCount) throw new AppError('INVITE_USED', 'You have already joined with another invitation.', 409);
  if (!(await loyaltySettings(q, businessId)).email_claims && !(await q.query(`select 1 from verified_contacts where guest_id = $1 and kind = 'phone'`, [guestId])).rowCount)
    throw new AppError('PHONE_NEEDED', 'This offer needs a verified mobile number. You can also ask staff.', 409);
  await q.query(`update invitations set status = 'accepted', friend_id = $2, accepted_at = app_now() where id = $1`, [i.id, guestId]);
  await notify(q, businessId, seatingId);
  return { ok: true };
}

/** Accepted invitations where both people are at this table and staff have not confirmed them yet. */
export const waitingReferrals = async (q: Q, seatingId: string) => (await q.query(
  `select i.id, a.first_name as inviter, b.first_name as friend, i.percent from invitations i join guests a on a.id = i.inviter_id join guests b on b.id = i.friend_id
   where i.status = 'accepted' and i.expires_at > app_now() and not exists (select 1 from benefit_holds h where h.invitation_id = i.id and h.status <> 'released')
     and exists (select 1 from guest_sessions s where s.seating_id = $1 and s.guest_id = i.inviter_id) and exists (select 1 from guest_sessions s where s.seating_id = $1 and s.guest_id = i.friend_id)
     and not exists (select 1 from visits v where v.guest_id = i.friend_id and v.seating_id <> $1) order by i.accepted_at`, [seatingId])).rows as { id: string; inviter: string; friend: string; percent: number }[];

export async function confirmReferral(q: Q, u: Actor, seatingId: string, id: string) {
  const seat = (await q.query('select status from seatings where id = $1 for update', [seatingId])).rows[0];
  if (!seat) throw notFound('That table session');
  if (seat.status === 'closed') throw new AppError('SEATING_CLOSED', 'This table has been closed.', 409);
  const ids = (await q.query('select inviter_id, friend_id from invitations where id = $1', [id])).rows[0];
  if (!ids) throw notFound('That invitation');
  await q.query('select 1 from guests where id = any($1) order by id for update', [[ids.inviter_id, ids.friend_id]]);
  const i = (await q.query('select * from invitations where id = $1 for update', [id])).rows[0];
  if (!(await waitingReferrals(q, seatingId)).some(x => x.id === id)) throw new AppError('CHANGED', 'This invitation can no longer be confirmed here. Both guests must be signed in at this table.', 409);
  const busy = (await q.query(`select g.first_name as name from benefit_holds h join guests g on g.id = h.guest_id where h.guest_id = any($1) and h.seating_id = $2 and h.status <> 'released' limit 1`, [[i.inviter_id, i.friend_id], seatingId])).rows[0];
  if (busy) throw new AppError('ONE_AT_A_TIME', `${busy.name} is already using another reward on this visit. Remove it first.`, 409);
  for (const g of [i.inviter_id, i.friend_id]) await q.query('insert into benefit_holds(business_id, guest_id, seating_id, invitation_id, percent) values ($1,$2,$3,$4,$5)', [u.businessId, g, seatingId, id, i.percent]);
  await refreshBenefits(q, seatingId);
  await audit(q, u, 'referral.confirmed', { id });
  await notify(q, u.businessId, seatingId);
}

/** Counts the new guest once every bill holding either discounted main course is paid. Both earn a visit. */
export async function convertReferrals(q: Q, businessId: string, seatingId: string) {
  const done = (await q.query(
    `update invitations i set status = 'converted', converted_at = app_now() where i.status = 'accepted'
       and (select count(*) from benefit_holds h where h.invitation_id = i.id and h.seating_id = $1 and h.status = 'committed') = 2
       and not exists (select 1 from benefit_holds h join order_lines l on l.id = h.line_id where h.invitation_id = i.id and h.status = 'committed'
         and l.total_minor - (select coalesce(sum(x.amount_minor), 0) from benefit_holds x where x.line_id = l.id and x.status <> 'released')
           > (select coalesce(sum(a.amount_minor), 0) from check_allocations a join checks c on c.id = a.check_id where a.line_id = l.id and c.status = 'paid'))
     returning i.id`, [seatingId])).rows;
  for (const i of done) await q.query(
    `insert into visits(business_id, guest_id, seating_id, check_id) select business_id, guest_id, seating_id, check_id from benefit_holds where invitation_id = $1 and status = 'committed' on conflict (guest_id, seating_id) do nothing`, [i.id]);
}

export async function walletReferral(q: Q, guestId: string) {
  const mine = (await q.query('select *, expires_at <= app_now() as expired from invitations where inviter_id = $1 order by created_at desc limit 1', [guestId])).rows[0];
  const joined = (await q.query(
    `select g.first_name as "from", i.percent from invitations i join guests g on g.id = i.inviter_id where i.friend_id = $1 and i.status = 'accepted' and i.expires_at > app_now()
       and not exists (select 1 from benefit_holds h where h.invitation_id = i.id and h.status = 'committed')`, [guestId])).rows[0];
  return {
    invite: mine && mine.status !== 'revoked' && mine.status !== 'refunded' ? {
      code: mine.status === 'open' && !mine.expired ? unseal(mine.code_enc) : '', percent: mine.percent as number, expiresAt: mine.expires_at as Date,
      status: (mine.status !== 'converted' && mine.expired ? 'expired' : mine.status) as 'open' | 'accepted' | 'converted' | 'expired',
    } : null,
    joined: (joined ?? null) as { from: string; percent: number } | null,
    isNew: !(await q.query('select 1 from visits where guest_id = $1', [guestId])).rowCount && !(await q.query('select 1 from invitations where friend_id = $1', [guestId])).rowCount,
  };
}
