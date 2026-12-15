import { cookies } from 'next/headers';
import { adminTx, type Q } from './db';
import { sha } from './crypto';
import type { Actor } from './orders';

export type Guest = { id: string; businessId: string; seatingId: string; label: string };
export const COOKIE = { staff: 'tl_staff', guest: 'tl_guest', device: 'tl_device' } as const;
const secure = () => (process.env.BASE_URL ?? '').startsWith('https://');

export async function setCookie(name: string, value: string, days: number) {
  (await cookies()).set(name, value, { httpOnly: true, sameSite: 'lax', secure: secure(), path: '/', maxAge: Math.round(days * 86400) });
}
const read = async (n: string) => (await cookies()).get(n)?.value;

export async function currentUser(): Promise<(Omit<Actor, 'businessId'> & { businessId: string | null }) | null> {
  const t = await read(COOKIE.staff);
  if (!t) return null;
  return adminTx(async q => (await q.query(
    `select u.id, u.business_id as "businessId", u.role, u.name from sessions s join users u on u.id = s.user_id where s.token_hash = $1 and s.expires_at > now() and u.active`, [sha(t)])).rows[0] ?? null);
}
export async function currentGuest(): Promise<Guest | null> {
  const t = await read(COOKIE.guest);
  if (!t) return null;
  return adminTx(async q => (await q.query(
    `select id, business_id as "businessId", seating_id as "seatingId", label from guest_sessions where token_hash = $1 and expires_at > now()`, [sha(t)])).rows[0] ?? null);
}
export async function currentDevice(): Promise<{ id: string; businessId: string; label: string } | null> {
  const t = await read(COOKIE.device);
  if (!t) return null;
  return adminTx(async q => (await q.query(`select id, business_id as "businessId", label from staff_devices where token_hash = $1 and active`, [sha(t)])).rows[0] ?? null);
}
/** One wallet per restaurant, so signing in at one never signs you out of another. */
export const walletCookie = (businessId: string) => `tl_w_${businessId.slice(0, 8)}`;
export async function currentWallet(businessId: string): Promise<{ guestId: string } | null> {
  const t = await read(walletCookie(businessId));
  if (!t) return null;
  return adminTx(async q => (await q.query('select guest_id as "guestId" from wallet_sessions where token_hash = $1 and business_id = $2 and expires_at > now()', [sha(t), businessId])).rows[0] ?? null);
}
export async function dropWallet(businessId: string) {
  const t = await read(walletCookie(businessId));
  if (t) await adminTx(q => q.query('delete from wallet_sessions where token_hash = $1', [sha(t)]));
  (await cookies()).delete(walletCookie(businessId));
}
/** Signs the person out everywhere except on this device. */
export async function endOtherSessions(q: Q, userId: string) {
  const t = await read(COOKIE.staff);
  await q.query('delete from sessions where user_id = $1 and token_hash <> $2', [userId, t ? sha(t) : '']);
}
/** The restaurant a platform operator may look at right now, if any. */
export async function currentSupport(userId: string): Promise<{ businessId: string; until: Date } | null> {
  return adminTx(async q => (await q.query('select business_id as "businessId", expires_at as until from support_access where user_id = $1 and ended_at is null and expires_at > now() order by started_at desc limit 1', [userId])).rows[0] ?? null);
}
export async function endStaffSession() {
  const t = await read(COOKIE.staff);
  if (t) await adminTx(q => q.query('delete from sessions where token_hash = $1', [sha(t)]));
  (await cookies()).delete(COOKIE.staff);
}
