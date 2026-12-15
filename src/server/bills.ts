import type { Q } from './db';
import { AppError, notFound } from './errors';
import { PAYMENT_TYPES, splitLines, totals, type PaymentType } from '../lib/money';
import { loadRates } from './menu';
import { audit, notify, type Actor } from './orders';
import { onCheckPaid, onCheckRefunded, tableGuests } from './loyalty';
import { waitingReferrals } from './referrals';

const location = async (q: Q) => (await q.query('select * from locations order by name limit 1')).rows[0];

export async function getBill(q: Q, seatingId: string) {
  const loc = await location(q);
  const rates = await loadRates(q, loc.id);
  const lines = (await q.query(
    `select l.id, l.name, l.qty, (l.total_minor - h.off)::int as total, h.off as discount, l.options, g.label as guest, o.number,
       (l.total_minor - h.off - coalesce((select sum(a.amount_minor) from check_allocations a where a.line_id = l.id), 0))::int as unassigned
     from order_lines l join orders o on o.id = l.order_id left join guest_sessions g on g.id = o.guest_session_id
     cross join lateral (select coalesce(sum(b.amount_minor), 0)::int as off from benefit_holds b where b.line_id = l.id and b.status <> 'released') h
     where o.seating_id = $1 and o.status not in ('submitted','rejected','cancelled') order by o.created_at, l.sort`, [seatingId])).rows;
  const waiting = (await q.query(`select count(*) as n from orders where seating_id = $1 and status = 'submitted'`, [seatingId])).rows[0].n as number;
  const checks = (await q.query(
    `select c.*, coalesce((select json_agg(json_build_object('lineId', a.line_id, 'amount', a.amount_minor)) from check_allocations a where a.check_id = c.id), '[]') as parts
     from checks c where c.seating_id = $1 order by c.created_at, c.label`, [seatingId])).rows.map(c => {
    const subtotal = c.status === 'open' ? c.parts.reduce((s: number, p: { amount: number }) => s + p.amount, 0) : c.subtotal_minor;
    return {
      id: c.id as string, label: c.label as string, status: c.status as 'open' | 'paid' | 'refunded', subtotal: subtotal as number,
      parts: c.parts as { lineId: string; amount: number }[], guestId: c.guest_id as string | null, paymentType: c.payment_type as PaymentType | null, tip: c.tip_minor as number,
      posInvoice: c.pos_invoice as string | null, paidAt: c.paid_at as string | null,
      paid: c.status === 'open' ? null : { subtotal: c.subtotal_minor, fee: c.fee_minor, tax: c.tax_minor, taxBp: c.tax_bp, total: c.total_minor },
      options: Object.fromEntries(PAYMENT_TYPES.map(p => [p, totals(subtotal, loc.service_fee_bp, rates[p])])) as Record<PaymentType, ReturnType<typeof totals>>,
    };
  });
  const subtotal = lines.reduce((s, l) => s + l.total, 0) as number;
  return {
    lines: lines as { id: string; name: string; qty: number; total: number; discount: number; options: { name: string }[]; guest: string | null; number: number; unassigned: number }[],
    benefits: (await q.query(
      `select h.id, h.amount_minor as amount, h.status, g.first_name as guest, case when h.invitation_id is not null then 'Friend offer' when h.reward_id is null then d.name when (select kind from rewards r where r.id = h.reward_id) = 'birthday' then 'Birthday dessert' else 'Free starter' end as label, l.name as "on"
       from benefit_holds h join guests g on g.id = h.guest_id left join dishes d on d.id = h.dish_id left join order_lines l on l.id = h.line_id where h.seating_id = $1 and h.status <> 'released' order by h.created_at`, [seatingId])).rows as { id: string; amount: number; status: string; guest: string; label: string; on: string | null }[],
    guests: await tableGuests(q, seatingId), referrals: await waitingReferrals(q, seatingId),
    checks, waiting, subtotal, unassigned: lines.reduce((s, l) => s + l.unassigned, 0) as number, rates, feeBp: loc.service_fee_bp as number, posMode: loc.pos_mode as string,
    options: Object.fromEntries(PAYMENT_TYPES.map(p => [p, totals(subtotal, loc.service_fee_bp, rates[p])])) as Record<PaymentType, ReturnType<typeof totals>>,
  };
}

async function lockSeating(q: Q, id: string) {
  const s = (await q.query('select id, status from seatings where id = $1 for update', [id])).rows[0];
  if (!s) throw notFound('That table session');
  if (s.status === 'closed') throw new AppError('SEATING_CLOSED', 'This table is already closed.', 409);
  return s;
}

export type SplitPlan = { mode: 'single' } | { mode: 'equal'; people: number } | { mode: 'guest' } | { mode: 'items'; parts: string[][] };

/** Rebuilds the unpaid bills. Paid bills never change. */
export async function splitBill(q: Q, u: Actor, seatingId: string, plan: SplitPlan) {
  await lockSeating(q, seatingId);
  await q.query(`delete from checks where seating_id = $1 and status = 'open'`, [seatingId]);
  const bill = await getBill(q, seatingId);
  const left = bill.lines.filter(l => l.unassigned > 0);
  const freeOnly = !left.length && bill.benefits.some(h => h.status === 'held' && h.amount > 0);
  if (!left.length && !freeOnly) throw new AppError('NOTHING_TO_BILL', 'There is nothing left to bill on this table.', 409);

  const shares: { label: string; parts: Map<string, number>; guestId?: string | null }[] = [];
  const paidCount = bill.checks.length;
  const guestOf = async (label: string) => (await q.query('select guest_id from guest_sessions where seating_id = $1 and label = $2', [seatingId, label])).rows[0]?.guest_id ?? null;
  if (plan.mode === 'equal') {
    splitLines(left.map(l => l.unassigned), plan.people).forEach((amounts, p) =>
      shares.push({ label: `Person ${p + 1}`, parts: new Map(left.map((l, i) => [l.id, amounts[i]])) }));
  } else if (plan.mode === 'guest') {
    for (const l of left) {
      const label = l.guest ?? 'Table';
      let s = shares.find(x => x.label === label);
      if (!s) shares.push(s = { label, parts: new Map(), guestId: await guestOf(label) });
      s.parts.set(l.id, l.unassigned);
    }
  } else if (plan.mode === 'items') {
    const known = new Set(left.map(l => l.id));
    if (plan.parts.flat().some(id => !known.has(id))) throw new AppError('BILL_CHANGED', 'The bill changed. Please split it again.', 409);
    plan.parts.forEach((_, i) => shares.push({ label: `Bill ${paidCount + i + 1}`, parts: new Map() }));
    const rest = new Map<string, number>();
    for (const l of left) {
      const owners = plan.parts.flatMap((ids, i) => (ids.includes(l.id) ? [i] : []));
      if (!owners.length) { rest.set(l.id, l.unassigned); continue; }
      splitLines([l.unassigned], owners.length).forEach((a, i) => shares[owners[i]].parts.set(l.id, a[0]));
    }
    if (rest.size) shares.push({ label: 'Remaining items', parts: rest });
  } else {
    shares.push({ label: paidCount ? 'Remaining bill' : 'Table bill', parts: new Map(left.map(l => [l.id, l.unassigned])) });
  }
  // When points cover everything, one empty bill is still settled so the points are spent.
  if (freeOnly) shares.splice(0, shares.length, { label: 'Paid with points', parts: new Map() });
  for (const s of shares.filter(x => freeOnly || [...x.parts.values()].some(v => v > 0))) {
    const c = (await q.query('insert into checks(business_id, seating_id, label, guest_id) values ($1,$2,$3,$4) returning id', [u.businessId, seatingId, s.label, s.guestId ?? null])).rows[0];
    for (const [line, amount] of s.parts) {
      if (amount > 0) await q.query('insert into check_allocations(business_id, check_id, line_id, amount_minor) values ($1,$2,$3,$4)', [u.businessId, c.id, line, amount]);
    }
  }
  await q.query(`update assistance_requests set status = 'done', done_at = now() where seating_id = $1 and kind = 'split' and status = 'open'`, [seatingId]);
  await notify(q, u.businessId, seatingId);
  return getBill(q, seatingId);
}

export async function settleCheck(q: Q, u: Actor, checkId: string, input: { paymentType: PaymentType; tip: number; posInvoice: string; posTotal: number | null; expectedTotal: number; guestId?: string | null }) {
  const ref = (await q.query('select seating_id from checks where id = $1', [checkId])).rows[0];
  if (!ref) throw new AppError('BILL_CHANGED', 'This bill was split again. Please use the updated bills.', 409);
  await lockSeating(q, ref.seating_id);
  const bill = await getBill(q, ref.seating_id);
  const c = bill.checks.find(x => x.id === checkId);
  if (!c) throw new AppError('BILL_CHANGED', 'This bill was split again. Please use the updated bills.', 409);
  if (c.status !== 'open') throw new AppError('ALREADY_PAID', `${c.label} has already been settled.`, 409);
  const t = c.options[input.paymentType];
  if (t.total !== input.expectedTotal) throw new AppError('BILL_CHANGED', 'The total changed. Please check it and settle again.', 409, { total: t.total });
  const guestId = input.guestId === undefined ? c.guestId : input.guestId;
  if (guestId && !bill.guests.some(g => g.id === guestId)) throw new AppError('INVALID', 'That guest is not at this table.');
  await q.query(
    `update checks set status='paid', subtotal_minor=$2, fee_minor=$3, tax_bp=$4, tax_minor=$5, total_minor=$6, tip_minor=$7, payment_type=$8, pos_invoice=$9, pos_total_minor=$10, cashier_id=$11, guest_id=$12, paid_at=app_now() where id=$1`,
    [checkId, t.subtotal, t.fee, bill.rates[input.paymentType], t.tax, t.total, input.tip, input.paymentType, input.posInvoice || null, input.posTotal, u.id, guestId]);
  await onCheckPaid(q, u.businessId, ref.seating_id, checkId, guestId, t.total);
  const mismatch = input.posTotal !== null && input.posTotal !== t.total;
  await audit(q, u, mismatch ? 'check.settled_pos_mismatch' : 'check.settled', { check: c.label, total: t.total, posTotal: input.posTotal, paymentType: input.paymentType });
  await notify(q, u.businessId, ref.seating_id);
  return { total: t.total, mismatch };
}

export async function refundCheck(q: Q, u: Actor, checkId: string, reason: string) {
  await q.query('select 1 from seatings where id = (select seating_id from checks where id = $1) for update', [checkId]);
  const c = (await q.query('select * from checks where id = $1 for update', [checkId])).rows[0];
  if (!c) throw notFound('That bill');
  if (c.status !== 'paid') throw new AppError('NOT_PAID', 'Only a paid bill can be refunded once.', 409);
  await q.query('insert into refunds(business_id, check_id, amount_minor, reason, by_user, created_at) values ($1,$2,$3,$4,$5,app_now())', [u.businessId, checkId, c.total_minor + c.tip_minor, reason, u.id]);
  await q.query(`update checks set status = 'refunded' where id = $1`, [checkId]);
  await onCheckRefunded(q, u, checkId);
  await audit(q, u, 'check.refunded', { check: c.label, amount: c.total_minor + c.tip_minor, reason });
  await notify(q, u.businessId, c.seating_id);
}

export async function closeSeating(q: Q, u: Actor, seatingId: string, reason: string) {
  await lockSeating(q, seatingId);
  const bill = await getBill(q, seatingId);
  const active = (await q.query(`select count(*) as n from orders where seating_id = $1 and status in ('submitted','accepted','preparing','ready')`, [seatingId])).rows[0].n;
  const unpaid = bill.unassigned > 0 || bill.benefits.some(h => h.status === 'held' && h.amount > 0) || bill.checks.some(c => c.status === 'open');
  if (active > 0) throw new AppError('ORDERS_ACTIVE', 'Serve, reject or cancel every order before closing the table.', 409);
  if (unpaid) {
    if (!['owner', 'manager'].includes(u.role)) throw new AppError('UNPAID', 'Settle every bill before closing. A manager can close it with a reason.', 409);
    if (!reason.trim()) throw new AppError('REASON_REQUIRED', 'This table has an unpaid bill. Give a reason to close it.');
    await audit(q, u, 'seating.closed_unpaid', { reason, unpaid: bill.unassigned + bill.checks.filter(c => c.status === 'open').reduce((s, c) => s + c.subtotal, 0) });
  }
  await q.query(`update benefit_holds set status = 'released', line_id = null where seating_id = $1 and status = 'held'`, [seatingId]);
  await q.query(`update seatings set status = 'closed', closed_at = now(), close_reason = $2 where id = $1`, [seatingId, reason || null]);
  await q.query(`update assistance_requests set status = 'done', done_at = now() where seating_id = $1 and status = 'open'`, [seatingId]);
  await notify(q, u.businessId, seatingId);
}

export async function daySummary(q: Q, day: string | null) {
  const loc = await location(q);
  const d = day ?? (await q.query(`select app_today() as d`)).rows[0].d;
  const byType = (await q.query(
    `select c.payment_type as type, coalesce(u.name, 'Unknown') as cashier, count(*) as bills, sum(subtotal_minor) as sales, sum(fee_minor) as fees, sum(tax_minor) as tax, sum(tip_minor) as tips, sum(total_minor + tip_minor) as collected
     from checks c left join users u on u.id = c.cashier_id where c.status <> 'open' and (c.paid_at at time zone $2)::date = $1 group by 1, 2 order by 1, 2`, [d, loc.timezone])).rows;
  const refunds = (await q.query(
    `select coalesce(sum(r.amount_minor), 0) as total, coalesce(sum(r.amount_minor) filter (where c.payment_type = 'cash'), 0) as cash
     from refunds r join checks c on c.id = r.check_id where (r.created_at at time zone $2)::date = $1`, [d, loc.timezone])).rows[0];
  const top = (await q.query(
    `select l.name, sum(l.qty) as qty from order_lines l join orders o on o.id = l.order_id join seatings s on s.id = o.seating_id where o.status not in ('submitted','rejected','cancelled') and s.local_date = $1 group by 1 order by 2 desc, 1 limit 5`, [d])).rows;
  const closing = (await q.query('select expected_minor as expected, counted_minor as counted, created_at as "at" from cash_closings where day = $1 order by created_at desc limit 1', [d])).rows[0] ?? null;
  const cashExpected = byType.filter(r => r.type === 'cash').reduce((s, r) => s + r.collected, 0) - refunds.cash;
  return { day: d as string, byType, refunds: refunds.total as number, cashExpected, top, closing };
}
