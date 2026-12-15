import type { Q } from './db';
import { AppError, notFound } from './errors';
import { sha } from './crypto';
import { loadMenu } from './menu';
import { completeVisits, refreshBenefits } from './loyalty';

export type Actor = { id: string; businessId: string; role: string; name: string };
export type CartLine = { dishId: string; optionIds: string[]; qty: number };
type Placement = { key: string; lines: CartLine[]; note: string; allergyNote: string; expectedSubtotal: number };

export const notify = (q: Q, businessId: string, seatingId = '') => q.query(`select pg_notify('tableloop', $1)`, [`${businessId}|${seatingId}`]);
export const audit = (q: Q, u: Actor, action: string, detail: object) =>
  q.query('insert into audit_log(business_id, user_id, action, detail) values ($1,$2,$3,$4)', [u.businessId, u.id, action, JSON.stringify(detail)]);

async function priceLines(q: Q, lines: CartLine[]) {
  const menu = await loadMenu(q, 'en');
  if (!menu.location.accepting) throw new AppError('NOT_ACCEPTING', 'This restaurant is not taking orders from phones right now. Please ask staff.', 409);
  const problems: string[] = [];
  const priced = lines.map(line => {
    const d = menu.dishes.find(x => x.id === line.dishId);
    if (!d || !d.available) { problems.push(`${d?.nameEn ?? 'An item'} is no longer available.`); return null; }
    const picked = new Set(line.optionIds);
    const options: { id: string; name: string; price: number }[] = [];
    for (const g of d.groups) {
      const chosen = g.options.filter(o => picked.has(o.id));
      for (const o of chosen) {
        if (!o.available) problems.push(`${o.nameEn} for ${d.nameEn} is sold out.`);
        picked.delete(o.id);
        options.push({ id: o.id, name: o.nameEn, price: o.price });
      }
      if (chosen.length < g.min || chosen.length > g.max) problems.push(`Please check the choices for ${d.nameEn}.`);
    }
    if (picked.size) problems.push(`An option for ${d.nameEn} no longer exists.`);
    const unit = d.price + options.reduce((s, o) => s + o.price, 0);
    return { dishId: d.id, name: d.nameEn, options, unit, qty: line.qty, total: unit * line.qty };
  });
  if (problems.length) throw new AppError('MENU_CHANGED', problems.join(' '), 409, { problems });
  return { menu, lines: priced as NonNullable<(typeof priced)[number]>[] };
}

export async function placeOrder(q: Q, guest: { id: string; businessId: string; seatingId: string }, input: Placement) {
  const hash = sha(JSON.stringify([input.lines, input.note, input.allergyNote]));
  const seating = (await q.query('select status from seatings where id = $1 for update', [guest.seatingId])).rows[0];
  // Checked inside the seating lock, so a double tap always finds the first order.
  const prior = (await q.query('select id, number, payload_hash from orders where guest_session_id = $1 and idem_key = $2', [guest.id, input.key])).rows[0];
  if (prior) {
    if (prior.payload_hash !== hash) throw new AppError('IDEMPOTENCY_CONFLICT', 'This order was already sent with different items.', 409);
    return { id: prior.id as string, number: prior.number as number, repeated: true };
  }
  if (!seating || seating.status === 'closed') throw new AppError('SEATING_CLOSED', 'This table has been closed. Please scan the QR code again.', 409);
  const { menu, lines } = await priceLines(q, input.lines);
  const subtotal = lines.reduce((s, l) => s + l.total, 0);
  if (subtotal !== input.expectedSubtotal) {
    throw new AppError('MENU_CHANGED', 'A price has changed. Please review your order and send it again.', 409, { subtotal });
  }
  const no = (await q.query('update locations set next_order_no = next_order_no + 1 where id = $1 returning next_order_no - 1 as n', [menu.location.id])).rows[0].n;
  const o = (await q.query(
    `insert into orders(business_id, location_id, seating_id, guest_session_id, number, note, allergy_note, idem_key, payload_hash)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9) returning id`,
    [guest.businessId, menu.location.id, guest.seatingId, guest.id, no, input.note, input.allergyNote, input.key, hash])).rows[0];
  for (const [i, l] of lines.entries()) {
    await q.query(
      `insert into order_lines(business_id, order_id, dish_id, name, options, unit_minor, qty, total_minor, sort) values ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
      [guest.businessId, o.id, l.dishId, l.name, JSON.stringify(l.options), l.unit, l.qty, l.total, i]);
  }
  await q.query('insert into order_transitions(business_id, order_id, to_status) values ($1,$2,$3)', [guest.businessId, o.id, 'submitted']);
  await notify(q, guest.businessId, guest.seatingId);
  return { id: o.id as string, number: no as number, repeated: false };
}

const NEXT: Record<string, string[]> = {
  submitted: ['accepted', 'rejected'], accepted: ['preparing', 'cancelled'], preparing: ['ready', 'cancelled'], ready: ['served', 'cancelled'],
};
// Kitchen staff may do everything except cancel an accepted order.
const KITCHEN_MOVES = new Set(['accepted', 'rejected', 'preparing', 'ready', 'served']);

export async function moveOrder(q: Q, u: Actor, orderId: string, to: string, reason = '') {
  const ref = (await q.query('select seating_id from orders where id = $1', [orderId])).rows[0];
  if (!ref) throw notFound('That order');
  const seating = (await q.query('select status from seatings where id = $1 for update', [ref.seating_id])).rows[0];
  const o = (await q.query('select status, number from orders where id = $1 for update', [orderId])).rows[0];
  if (o.status === to) return { status: to };
  if (!NEXT[o.status]?.includes(to)) throw new AppError('BAD_TRANSITION', `Order #${o.number} is already ${o.status}. The screen has been refreshed.`, 409);
  if (u.role === 'kitchen' && !KITCHEN_MOVES.has(to)) throw new AppError('FORBIDDEN', 'Ask a manager or cashier to cancel this order.', 403);
  if ((to === 'rejected' || to === 'cancelled') && !reason.trim()) throw new AppError('REASON_REQUIRED', 'Please give a reason the guest will see.');
  if (to === 'cancelled') {
    const paid = (await q.query(
      `select 1 from check_allocations a join checks c on c.id = a.check_id join order_lines l on l.id = a.line_id where l.order_id = $1 and c.status <> 'open' and a.amount_minor > 0 limit 1`, [orderId])).rows[0];
    const used = (await q.query(`select 1 from benefit_holds h join order_lines l on l.id = h.line_id where l.order_id = $1 and h.status = 'committed' limit 1`, [orderId])).rows[0];
    if (paid || used) throw new AppError('ALREADY_PAID', 'Part of this order is already paid. Refund the bill first.', 409);
    await q.query(`delete from check_allocations a using order_lines l where l.id = a.line_id and l.order_id = $1`, [orderId]);
    await q.query(`delete from checks c where c.seating_id = $1 and c.status = 'open' and not exists (select 1 from check_allocations a where a.check_id = c.id)`, [ref.seating_id]);
    await audit(q, u, 'order.cancelled', { number: o.number, reason });
  }
  // Accepting the first order also opens the table.
  if (to === 'accepted' && seating.status === 'requested') await q.query(`update seatings set status = 'open', opened_at = now() where id = $1`, [ref.seating_id]);
  await q.query('update orders set status = $2, reason = $3, updated_at = now() where id = $1', [orderId, to, reason || null]);
  await q.query('insert into order_transitions(business_id, order_id, from_status, to_status, by_user, reason) values ($1,$2,$3,$4,$5,$6)',
    [u.businessId, orderId, o.status, to, u.id, reason || null]);
  if (to === 'accepted' || to === 'cancelled') await refreshBenefits(q, ref.seating_id);
  if (['served', 'rejected', 'cancelled'].includes(to)) await completeVisits(q, u.businessId, ref.seating_id);
  await notify(q, u.businessId, ref.seating_id);
  return { status: to };
}

export async function listOrders(q: Q, where: { seatingId?: string }) {
  const { rows } = await q.query(
    `select o.id, o.number, o.status, o.note, o.allergy_note as "allergyNote", o.reason, o.created_at as "createdAt", o.updated_at as "updatedAt",
       o.pos_entered_at as "posEnteredAt", o.seating_id as "seatingId", t.label as "table", s.status as "seatingStatus", g.label as guest, g.id as "guestId",
       (select json_agg(json_build_object('id', l.id, 'name', l.name, 'qty', l.qty, 'total', l.total_minor, 'options', l.options) order by l.sort) from order_lines l where l.order_id = o.id) as lines
     from orders o join seatings s on s.id = o.seating_id join tables t on t.id = s.table_id left join guest_sessions g on g.id = o.guest_session_id
     where ($1::uuid is null and s.status <> 'closed') or o.seating_id = $1 order by o.created_at`, [where.seatingId ?? null]);
  return rows;
}
