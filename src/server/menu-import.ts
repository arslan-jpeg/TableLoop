// Adds or updates dishes from a spreadsheet. Allergens always need a separate check by a person afterwards.
import type { Q } from './db';
import { AppError } from './errors';
import { audit, notify, type Actor } from './orders';
import { table } from '../lib/csv';
import { dishBody, saveDish } from './routes';

export const MENU_COLUMNS = ['category', 'category_type', 'name', 'name_urdu', 'description', 'price', 'emoji', 'search_words', 'contains', 'may_contain', 'free_from'];
const ALLERGENS = new Set(['gluten', 'dairy', 'nuts', 'egg', 'fish', 'shellfish', 'sesame', 'soy']);
const list = (s: string) => [...new Set(s.toLowerCase().split(/[,;|]/).map(x => x.trim()).filter(Boolean))];

export async function importMenu(q: Q, u: Actor, csv: string, apply: boolean) {
  const rows = table(csv), has = (k: string) => k in (rows[0]?.cells ?? {});
  if (!rows.length) throw new AppError('INVALID', 'The file has no dishes. The first row must hold the column names.');
  for (const k of ['category', 'name', 'price']) if (!has(k)) throw new AppError('INVALID', `The file needs a column called “${k}”.`);
  if (rows.length > 500) throw new AppError('INVALID', 'Please import at most 500 dishes at a time.');
  const cats = new Map((await q.query('select id, name from categories')).rows.map(c => [(c.name as string).toLowerCase(), c.id as string]));
  const old = new Map((await q.query(`select d.*, c.name as category, coalesce((select name from translations t where t.entity_id = d.id and t.lang = 'ur'), '') as ur from dishes d join categories c on c.id = d.category_id where not d.archived`)).rows.map(d => [(d.name as string).toLowerCase(), d]));
  const seen = new Set<string>(), newCats = new Map<string, { name: string; kind: string }>();
  const out: { line: number; name: string; price: number; action: 'add' | 'update' | 'same' | 'error'; message: string }[] = [], work: { id: string | null; category: string; body: Record<string, unknown> }[] = [];
  for (const { line, cells: c } of rows) {
    const key = c.name.toLowerCase(), was = old.get(key);
    // An empty cell keeps what the dish already has.
    const text = (k: string, now: string) => c[k] || now, words = (k: string, now: string[]) => (c[k] ? list(c[k]) : now);
    const num = c.price.replace(/^(rs\.?|pkr)\s*/i, '').replace(/,/g, ''), price = /^\d+(\.\d{1,2})?$/.test(num) ? Math.round(Number(num) * 100) : NaN;
    const body = {
      name: c.name, nameUr: text('name_urdu', was?.ur ?? ''), description: text('description', was?.description ?? ''), price, emoji: text('emoji', was?.emoji ?? '🍽️'), available: (was?.available ?? true) as boolean,
      tags: words('search_words', was?.tags ?? []), allergens: words('contains', was?.allergens ?? []), crossContact: words('may_contain', was?.cross_contact ?? []), freeFrom: words('free_from', was?.free_from ?? []),
    };
    const odd = [...body.allergens, ...body.crossContact, ...body.freeFrom].find(a => !ALLERGENS.has(a)), kind = (c.category_type || 'other').toLowerCase();
    const parsed = dishBody.safeParse({ ...body, categoryId: '00000000-0000-4000-8000-000000000000' });
    const error = !c.name ? 'The name is missing.' : seen.has(key) ? 'This dish is in the file twice.' : !c.category ? 'The category is missing.' : c.category.length > 80 ? 'The category name is too long.' : Number.isNaN(price) ? `“${c.price}” is not a price.`
      : odd ? `“${odd}” is not a known allergen. Use: ${[...ALLERGENS].join(', ')}.` : !['starter', 'main', 'other'].includes(kind) ? 'The category type must be starter, main or other.' : !parsed.success ? parsed.error.issues[0].message : '';
    seen.add(key);
    const cat = c.category.toLowerCase();
    if (!error && !cats.has(cat) && !newCats.has(cat)) newCats.set(cat, { name: c.category, kind });
    const same = !!was && was.category.toLowerCase() === cat && JSON.stringify([was.name, was.ur, was.description, was.price_minor, was.emoji, was.tags, was.allergens, was.cross_contact, was.free_from])
      === JSON.stringify([body.name, body.nameUr, body.description, price, body.emoji, body.tags, body.allergens, body.crossContact, body.freeFrom]);
    const action = error ? 'error' : same ? 'same' : was ? 'update' : 'add';
    out.push({ line, name: c.name, price: price || 0, action, message: error });
    if (action === 'add' || action === 'update') work.push({ id: was?.id ?? null, category: cat, body });
  }
  const count = (a: string) => out.filter(r => r.action === a).length, result = { rows: out, add: count('add'), update: count('update'), same: count('same'), errors: count('error'), categories: [...newCats.values()].map(c => c.name) };
  if (!apply) return result;
  if (result.errors) throw new AppError('ROWS_WRONG', 'Some rows need fixing first.', 409, out.filter(r => r.message));
  let sort = (await q.query('select coalesce(max(sort), 0) as n from categories where sort < 99')).rows[0].n as number;
  for (const [k, c] of newCats) cats.set(k, (await q.query(`insert into categories(business_id, location_id, name, sort, kind) select $1, l.id, $2, $3, $4 from locations l order by l.name limit 1 returning id`, [u.businessId, c.name, ++sort, c.kind])).rows[0].id);
  for (const w of work) await saveDish(q, u, w.id, dishBody.parse({ ...w.body, categoryId: cats.get(w.category) }), true);
  if (work.length) { await audit(q, u, 'menu.imported', { name: `${result.add} added, ${result.update} changed` }); await notify(q, u.businessId); }
  return result;
}
