// A guest may ask for a copy of their data, or to be deleted. Money records stay, without anything that identifies them.
import type { Q } from './db';
import { AppError, notFound } from './errors';
import { audit, type Actor } from './orders';
import { optOut } from './campaigns';
import { unseal } from './vault';

export async function exportGuest(q: Q, u: Actor, id: string) {
  const g = (await q.query('select first_name as "firstName", birth_month as "birthMonth", birth_day as "birthDay", lang as language, created_at as joined from guests where id = $1 and deleted_at is null', [id])).rows[0];
  if (!g) throw notFound('That guest');
  const rows = async (sql: string) => (await q.query(sql, [id])).rows;
  const data = {
    ...g, contacts: (await rows('select kind, value_enc, verified_at from verified_contacts where guest_id = $1')).map(c => ({ kind: c.kind as string, value: unseal(c.value_enc), verifiedAt: c.verified_at as string })),
    permissions: await rows('select channel, granted, wording, created_at as "at" from consent_events where guest_id = $1 order by id'),
    visits: await rows('select v.local_date as date, c.total_minor / 100.0 as "billTotal" from visits v join checks c on c.id = v.check_id where v.guest_id = $1 order by v.local_date'),
    points: await rows('select points, source, note, created_at as "at" from loyalty_entries where guest_id = $1 order by id'),
    rewards: await rows('select kind, status, issued_at as "issuedAt", expires_at as "expiresAt" from rewards where guest_id = $1 order by issued_at'),
    feedback: await rows('select f.rating, f.comment, f.created_at as "at" from feedback f join guest_sessions s on s.id = f.guest_session_id where s.guest_id = $1'),
    orders: await rows(`select o.created_at as "at", o.note, o.allergy_note as "allergyNote", array_agg(l.qty || ' x ' || l.name) as dishes from orders o join guest_sessions s on s.id = o.guest_session_id join order_lines l on l.order_id = o.id where s.guest_id = $1 group by o.id order by o.created_at`),
    messages: await rows('select j.kind, d.channel, d.status, d.sent_at as "at" from deliveries d join jobs j on j.id = d.job_id where d.guest_id = $1 order by d.sent_at'),
  };
  await audit(q, u, 'guest.data_downloaded', { id });
  return data;
}

export async function forgetGuest(q: Q, u: Actor, id: string) {
  const g = (await q.query('select deleted_at from guests where id = $1 for update', [id])).rows[0];
  if (!g || g.deleted_at) throw notFound('That guest');
  if ((await q.query(`select 1 from benefit_holds where guest_id = $1 and status = 'held'`, [id])).rowCount) throw new AppError('IN_USE', 'This guest is using a reward at a table now. Try again after they have paid.', 409);
  if ((await q.query(`select 1 from deliveries where guest_id = $1 and status = 'sending'`, [id])).rowCount) throw new AppError('IN_USE', 'A message to this guest is being sent. Try again in a minute.', 409);
  const run = (sql: string) => q.query(sql, [id]);
  for (const ch of ['whatsapp', 'email'] as const) await optOut(q, u.businessId, id, ch, 'Guest deleted');
  await run(`update jobs set status = 'skipped', reason = 'guest_deleted', updated_at = app_now() where guest_id = $1 and status in ('waiting','sending','failed')`);
  await run('delete from mock_messages where delivery_id in (select id from deliveries where guest_id = $1)');
  await run(`delete from mock_messages m using verified_contacts v where v.guest_id = $1 and m.kind = 'verification' and m.masked = v.masked`);
  await run(`update deliveries set masked = '' where guest_id = $1`);
  await run('delete from verification_attempts a using verified_contacts v where v.guest_id = $1 and a.lookup = v.lookup');
  await run('delete from verified_contacts where guest_id = $1');
  await run('delete from wallet_sessions where guest_id = $1');
  await run(`update feedback set comment = '' where guest_session_id in (select id from guest_sessions where guest_id = $1)`);
  await run(`update orders set note = '', allergy_note = '' where guest_session_id in (select id from guest_sessions where guest_id = $1)`);
  await run('update guest_sessions set guest_id = null where guest_id = $1');
  await run(`update rewards set expires_at = least(expires_at, app_now()) where guest_id = $1 and status <> 'redeemed'`);
  await run(`update invitations set status = 'revoked' where (inviter_id = $1 or friend_id = $1) and status in ('open','accepted')`);
  await run(`update guests set first_name = 'Deleted guest', birth_month = null, birth_day = null, deleted_at = now() where id = $1`);
  await audit(q, u, 'guest.deleted', { id });
}
