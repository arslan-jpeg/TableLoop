// Thirty days of made-up visits, so the reports have something to show in a demo. Practice databases only.
import { randomUUID } from 'node:crypto';
import type { Q } from './db';
import { AppError } from './errors';
import { totals, PAYMENT_TYPES } from '../lib/money';
import { loadRates } from './menu';
import { loyaltySettings } from './loyalty';
import { digest, newRewardCode, seal } from './vault';

const NAMES = 'Adeel Bushra Danish Erum Faisal Gulnaz Haris Iqra Junaid Kiran Laiba Moiz Nadia Omar Parveen Qasim Rabia Saad Tania Umar Wajiha Yasir Zainab Asma Bilquis Dawood Fozia Hina Imran Javeria'.split(' ');
/** The same numbers every time, so a demo can be rehearsed. */
function dice(seed: number) { let a = seed; return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32; }; }
type Guest = { id: string; first: number; reward: string | null; used: boolean; visits: number };

export async function addSampleHistory(q: Q, businessId: string) {
  const l = (await q.query('select * from locations order by name limit 1 for update')).rows[0];
  if (l.setup_done.includes('sample')) throw new AppError('ALREADY_DONE', 'The sample visits are already there. Reset the demo data to start again.', 409);
  const dishes = (await q.query(`select d.id, d.name, d.price_minor as price, c.kind from dishes d join categories c on c.id = d.category_id where not d.archived and d.price_minor > 0 order by d.sort, d.name`)).rows as { id: string; name: string; price: number; kind: string }[];
  const tables = (await q.query('select id from tables where active order by label')).rows as { id: string }[], mains = dishes.filter(d => d.kind === 'main'), starters = dishes.filter(d => d.kind === 'starter');
  if (!mains.length || !tables.length) throw new AppError('INVALID', 'Add a main course and a table first.');
  const roll = dice(2027), pick = <T,>(a: readonly T[]) => a[Math.floor(roll() * a.length)], s = await loyaltySettings(q, businessId), rates = await loadRates(q, l.id);
  const cashier = (await q.query(`select id from users where role in ('cashier','manager','owner') order by role limit 1`)).rows[0]?.id ?? null;
  const add = async (sql: string, v: unknown[]) => (await q.query(`insert into ${sql} returning id`, v)).rows[0].id as string;
  const guests: Guest[] = [];
  let number = l.next_order_no as number, bills = 0;
  for (let ago = 30; ago >= 1; ago--) {
    const day = (await q.query('select app_today() - $1::int as d, extract(isodow from app_today() - $1::int)::int as w', [ago])).rows[0] as { d: string; w: number };
    for (let n = (day.w >= 5 ? 6 : 3) + Math.floor(roll() * 4); n > 0; n--) {
      const at = (await q.query('select ($1::date + make_interval(mins => $2::int)) at time zone $3::text as t', [day.d, Math.floor(roll() < 0.35 ? 780 + roll() * 120 : 1140 + roll() * 180), l.timezone])).rows[0].t as Date, paid = new Date(at.getTime() + 50 * 60_000);
      // About half the tables have a guest who joined. Some of them came before.
      const back = guests.filter(g => g.first - ago >= 3 && g.visits < 4);
      let g: Guest | null = null;
      if (roll() < 0.45 && back.length) g = pick(back);
      else if (roll() < 0.6 && guests.length < NAMES.length) {
        const value = `+92300555${1000 + guests.length}`, id = await add('guests(business_id, first_name, joined_on, created_at) values ($1,$2,$3,$4)', [businessId, NAMES[guests.length], day.d, at]);
        await add(`verified_contacts(business_id, guest_id, kind, lookup, value_enc, masked, verified_at) values ($1,$2,'phone',$3,$4,$5,$6)`, [businessId, id, digest('contact', `${businessId}:phone:${value}`), seal(value), `+923•••${value.slice(-3)}`, at]);
        guests.push(g = { id, first: ago, reward: null, used: false, visits: 0 });
      }
      const seating = await add(`seatings(business_id, table_id, status, created_at, opened_at, closed_at, local_date) values ($1,$2,'closed',$3,$3,$4,$5)`, [businessId, pick(tables).id, at, paid, day.d]);
      const phones = 1 + Math.floor(roll() * 3), sessions: string[] = [];
      for (let k = 0; k < phones; k++) sessions.push(await add('guest_sessions(business_id, seating_id, token_hash, label, expires_at, created_at, guest_id) values ($1,$2,$3,$4,$5,$5,$6)', [businessId, seating, `sample-${randomUUID()}`, `Guest ${k + 1}`, at, k ? null : g?.id ?? null]));
      if (g && !g.visits && starters.length) {
        const c = newRewardCode();
        g.reward = await add(`rewards(business_id, guest_id, status, code_lookup, code_enc, cap_minor, claimed_seating_id, issued_on, issued_at, expires_at) values ($1,$2,'active',$3,$4,$5,$6,$7,$8,$8::timestamptz + make_interval(hours => $9::int))`,
          [businessId, g.id, digest('reward', c), seal(c), s.welcome_cap_minor, seating, day.d, at, s.welcome_hours]);
      }
      const use = !!g?.reward && !g.used && g.visits > 0 && (g.first - ago) * 24 < s.welcome_hours && roll() < 0.7;
      const food = [...Array.from({ length: phones }, () => pick(mains)), ...Array.from({ length: Math.floor(roll() * 3) }, () => pick(dishes)), ...(use ? [pick(starters)] : [])];
      const order = await add(`orders(business_id, location_id, seating_id, guest_session_id, number, status, idem_key, payload_hash, created_at, updated_at) values ($1,$2,$3,$4,$5,'served',$6,'sample',$7,$8)`, [businessId, l.id, seating, sessions[0], number++, randomUUID(), at, paid]);
      const lines: { id: string; price: number }[] = [];
      for (const [k, d] of food.entries()) lines.push({ id: await add('order_lines(business_id, order_id, dish_id, name, unit_minor, qty, total_minor, sort) values ($1,$2,$3,$4,$5,1,$5,$6)', [businessId, order, d.id, d.name, d.price, k]), price: d.price });
      const free = use ? lines[lines.length - 1] : null, off = free ? Math.min(free.price, s.welcome_cap_minor) : 0, type = roll() < 0.5 ? 'cash' : pick(PAYMENT_TYPES);
      const t = totals(lines.reduce((a, x) => a + x.price, 0) - off, l.service_fee_bp, rates[type]);
      const check = await add(`checks(business_id, seating_id, label, status, subtotal_minor, fee_minor, tax_bp, tax_minor, total_minor, payment_type, cashier_id, paid_at, created_at, guest_id) values ($1,$2,'Table bill','paid',$3,$4,$5,$6,$7,$8,$9,$10,$10,$11)`, [businessId, seating, t.subtotal, t.fee, rates[type], t.tax, t.total, type, cashier, paid, g?.id ?? null]);
      for (const x of lines) { const amount = x.price - (x === free ? off : 0); if (amount) await q.query('insert into check_allocations(business_id, check_id, line_id, amount_minor) values ($1,$2,$3,$4)', [businessId, check, x.id, amount]); }
      bills++;
      if (!g) continue;
      const who = g.id, visit = await add('visits(business_id, guest_id, seating_id, check_id, local_date, completed_at) values ($1,$2,$3,$4,$5,$6)', [businessId, who, seating, check, day.d, paid]);
      const points = async (n: number, source: string, id: string) => { if (n) await add('loyalty_entries(business_id, guest_id, points, source, source_id, created_at) values ($1,$2,$3,$4,$5,$6)', [businessId, who, n, source, id, paid]); };
      await points(s.points_per_visit, 'visit', visit);
      if (free) {
        const hold = await add(`benefit_holds(business_id, guest_id, seating_id, reward_id, cap_minor, status, line_id, amount_minor, check_id, local_date, created_at) values ($1,$2,$3,$4,$5,'committed',$6,$7,$8,$9,$10)`, [businessId, who, seating, g.reward, s.welcome_cap_minor, free.id, off, check, day.d, paid]);
        await q.query(`update rewards set status = 'redeemed' where id = $1`, [g.reward]);
        await points(s.welcome_bonus, 'welcome_bonus', hold);
        g.used = true;
      }
      g.visits++;
    }
  }
  await q.query(`update locations set next_order_no = $1, setup_done = array_append(setup_done, 'sample')`, [number]);
  return { bills, guests: guests.length };
}
