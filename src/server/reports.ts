// Owner reports. Every number comes from real records, dated in the restaurant's own time zone.
import type { Q } from './db';
import { AppError } from './errors';

export async function report(q: Q, from: string | null, to: string | null) {
  const r = (await q.query(`select coalesce($2::date, app_today()) as "to", coalesce($1::date, coalesce($2::date, app_today()) - 29) as "from", (select timezone from locations order by name limit 1) as tz`, [from, to])).rows[0] as { from: string; to: string; tz: string };
  const days = (Date.parse(r.to) - Date.parse(r.from)) / 86400_000 + 1;
  if (days < 1 || days > 366) throw new AppError('INVALID', 'Choose a start date before the end date, at most one year apart.');
  const p = [r.from, r.to, r.tz], one = async (sql: string) => (await q.query(sql, p)).rows[0];
  const IN = (at: string) => `(${at} at time zone $3::text)::date between $1::date and $2::date`;
  const VISITS = 'v as (select guest_id, completed_at, local_date, row_number() over (partition by guest_id order by completed_at, id) as n from visits where completed_at is not null and refunded_at is null)';

  const sales = await one(
    `with paid as (select * from checks where status <> 'open' and ${IN('paid_at')}),
       back as (select c.* from refunds r join checks c on c.id = r.check_id where ${IN('r.created_at')})
     select (select count(*) from paid) as bills, (select coalesce(sum(subtotal_minor), 0) from paid) as gross, (select coalesce(sum(subtotal_minor), 0) from back) as refunded,
       (select coalesce(sum(tax_minor), 0) from paid) - (select coalesce(sum(tax_minor), 0) from back) as tax, (select coalesce(sum(fee_minor), 0) from paid) - (select coalesce(sum(fee_minor), 0) from back) as fees,
       (select coalesce(sum(tip_minor), 0) from paid) - (select coalesce(sum(tip_minor), 0) from back) as tips,
       (select coalesce(sum(h.amount_minor), 0) from benefit_holds h join paid on paid.id = h.check_id where h.status = 'committed') as discounts`);
  const guests = await one(
    `with ${VISITS}
     select (select count(*) from guest_sessions s join seatings t on t.id = s.seating_id where t.local_date between $1::date and $2::date) as scans,
       (select count(*) from rewards where kind = 'welcome' and issued_on between $1::date and $2::date) as claims, (select count(*) from v where n = 1 and local_date between $1::date and $2::date) as "firstVisits",
       (select count(*) from v where n > 1 and local_date between $1::date and $2::date) as "returnVisits",
       (select count(*) from benefit_holds h join rewards r on r.id = h.reward_id join checks c on c.id = h.check_id where r.kind = 'welcome' and h.status = 'committed' and ${IN('c.paid_at')}) as "starterUsed",
       (select count(*) from invitations where status = 'converted' and ${IN('converted_at')}) as friends,
       (select count(*) from review_clicks where ${IN('created_at')}) as "reviewClicks", (select count(distinct (guest_id, channel)) from consent_events where not granted and ${IN('created_at')}) as "optOuts"`);
  // Rates count only guests whose time has fully passed, so recent guests never drag a rate down.
  const rates = await one(
    `with ${VISITS}, firsts as (select * from v where n = 1 and local_date between $1::date and $2::date and completed_at + interval '336 hours' <= app_now()),
       w as (select status, expires_at <= app_now() as over from rewards where kind = 'welcome' and issued_on between $1::date and $2::date),
       i as (select status from invitations where friend_id is not null and expires_at <= app_now() and ${IN('accepted_at')})
     select (select count(*) from firsts) as "returnOf", (select count(*) from firsts f where exists (select 1 from v where v.guest_id = f.guest_id and v.n > 1 and v.completed_at <= f.completed_at + interval '336 hours')) as "returned",
       (select count(*) from w where over) as "starterOf", (select count(*) from w where over and status = 'redeemed') as "starterUsed", (select count(*) from w where not over and status <> 'redeemed') as "starterWaiting", (select count(*) from w where over and status <> 'redeemed') as "starterExpired",
       (select count(*) from i) as "friendsOf", (select count(*) from i where status = 'converted') as "friendsPaid"`);
  const messages = await one(
    `select count(*) filter (where status in ('sent','delivered','read')) as sent, count(*) filter (where status in ('delivered','read')) as delivered, count(*) filter (where status = 'failed') as failed,
       count(*) filter (where status in ('sending','unknown')) as unsure, coalesce(sum(cost_minor) filter (where status <> 'failed'), 0) as cost from deliveries where ${IN('sent_at')}`);
  const daily = (await q.query(
    `with paid as (select (paid_at at time zone $3::text)::date as day, sum(subtotal_minor) as total, count(*) as n from checks where status <> 'open' group by 1),
       back as (select (r.created_at at time zone $3::text)::date as day, sum(c.subtotal_minor) as total from refunds r join checks c on c.id = r.check_id group by 1)
     select d::date as day, (coalesce(paid.total, 0) - coalesce(back.total, 0))::bigint as sales, coalesce(paid.n, 0)::int as bills
     from generate_series($1::date, $2::date, interval '1 day') d left join paid on paid.day = d::date left join back on back.day = d::date order by d`, p)).rows as { day: string; sales: number; bills: number }[];
  const top = (await q.query(
    `select l.name, sum(l.qty)::int as qty, sum(l.total_minor)::bigint as total from order_lines l join orders o on o.id = l.order_id join seatings s on s.id = o.seating_id
     where o.status not in ('submitted','rejected','cancelled') and s.local_date between $1::date and $2::date group by 1 order by 3 desc, 1 limit 8`, [r.from, r.to])).rows as { name: string; qty: number; total: number }[];
  return {
    from: r.from, to: r.to, daily, top, sales: { ...sales, net: sales.gross - sales.refunded } as Record<'bills' | 'gross' | 'refunded' | 'tax' | 'fees' | 'tips' | 'discounts' | 'net', number>,
    guests: guests as Record<'scans' | 'claims' | 'firstVisits' | 'returnVisits' | 'starterUsed' | 'friends' | 'reviewClicks' | 'optOuts', number>,
    rates: rates as Record<'returnOf' | 'returned' | 'starterOf' | 'starterUsed' | 'starterWaiting' | 'starterExpired' | 'friendsOf' | 'friendsPaid', number>,
    messages: messages as Record<'sent' | 'delivered' | 'failed' | 'unsure' | 'cost', number>,
  };
}

/** One row for each paid bill. It holds no guest names or numbers. */
export async function billRows(q: Q, from: string, to: string): Promise<(string | number)[][]> {
  const rows = (await q.query(
    `select to_char(c.paid_at at time zone l.timezone, 'YYYY-MM-DD') as day, to_char(c.paid_at at time zone l.timezone, 'HH24:MI') as time, t.label as tbl, c.label, c.payment_type, u.name as cashier, c.subtotal_minor, c.fee_minor, c.tax_minor, c.total_minor, c.tip_minor,
       coalesce((select sum(h.amount_minor) from benefit_holds h where h.check_id = c.id and h.status = 'committed'), 0)::int as discount, c.pos_invoice, c.pos_total_minor, c.status
     from checks c join seatings s on s.id = c.seating_id join tables t on t.id = s.table_id join locations l on l.id = t.location_id left join users u on u.id = c.cashier_id
     where c.status <> 'open' and (c.paid_at at time zone l.timezone)::date between $1::date and $2::date order by c.paid_at`, [from, to])).rows;
  const rs = (n: number | null) => (n === null ? '' : n / 100);
  return [['Date', 'Time', 'Table', 'Bill', 'Payment', 'Cashier', 'Sales before tax', 'Discount given', 'Service fee', 'Tax', 'Total', 'Tip', 'POS invoice', 'POS total', 'Refunded'],
    ...rows.map(r => [r.day, r.time, r.tbl, r.label, r.payment_type, r.cashier ?? '', rs(r.subtotal_minor), rs(r.discount), rs(r.fee_minor), rs(r.tax_minor), rs(r.total_minor), rs(r.tip_minor), r.pos_invoice ?? '', rs(r.pos_total_minor), r.status === 'refunded' ? 'yes' : ''])];
}
