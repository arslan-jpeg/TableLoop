// Translations of the menu and the guest screens, edited by hand or imported from a spreadsheet.
import type { Q } from './db';
import { AppError } from './errors';
import { audit, notify, type Actor } from './orders';
import { builtIn, EDITABLE_KEYS, LANGUAGES, type Key } from '../lib/i18n';

export type Row = { kind: 'category' | 'dish' | 'choice' | 'option' | 'screen'; id: string; en: string; enDesc: string; text: string; desc: string; approved: boolean };

export async function translationRows(q: Q, lang: string): Promise<Row[]> {
  const items = (await q.query(
    `select x.kind, x.id, x.en, x."enDesc", coalesce(t.name, '') as text, coalesce(t.description, '') as desc, coalesce(t.approved, false) as approved from (
       select 1 as n, 'category' as kind, id, name as en, '' as "enDesc", sort from categories
       union all select 2, 'dish', id, name, description, sort from dishes where not archived
       union all select 3, 'choice', g.id, g.name, '', g.sort from modifier_groups g join dishes d on d.id = g.dish_id where not d.archived
       union all select 4, 'option', o.id, o.name, '', o.sort from modifier_options o join modifier_groups g on g.id = o.group_id join dishes d on d.id = g.dish_id where not d.archived) x
     left join translations t on t.entity_id = x.id and t.lang = $1 order by x.n, x.sort, x.en, x.id`, [lang])).rows as Row[];
  const own = new Map((await q.query('select key, text, approved from ui_texts where lang = $1', [lang])).rows.map(r => [r.key as string, r]));
  return [...items, ...EDITABLE_KEYS.map(k => {
    const o = own.get(k), std = builtIn(lang, k);
    return { kind: 'screen' as const, id: k as string, en: builtIn('en', k)!, enDesc: '', text: (o?.text ?? std ?? '') as string, desc: '', approved: o ? o.approved as boolean : !!std };
  })];
}
export const progress = (rows: Row[]) => ({ total: rows.length, done: rows.filter(r => r.text && r.approved).length, drafts: rows.filter(r => r.text && !r.approved).length });
/** Wording a restaurant changed, sent to guests' phones. Drafts are never included. */
export const screenTexts = async (q: Q, lang: string) => Object.fromEntries((await q.query('select key, text from ui_texts where lang = $1 and approved', [lang])).rows.map(r => [r.key, r.text])) as Partial<Record<Key, string>>;

const blanks = (s: string) => [...new Set(s.match(/\{\w+\}/g) ?? [])].sort().join(' ');
export type Change = { id: string; text: string; desc?: string; line?: number };
/** Checks every row first. Nothing is saved while any row has a problem. An empty cell changes nothing. */
export async function saveTranslations(q: Q, u: Actor, lang: string, changes: Change[], o: { approved: boolean; apply: boolean }) {
  if (!(lang in LANGUAGES) || lang === 'en') throw new AppError('INVALID', 'Choose a language other than English.');
  const rows = new Map((await translationRows(q, lang)).map(r => [r.id, r]));
  const errors: { line: number; message: string }[] = [], good: { row: Row; text: string; desc: string }[] = [], seen = new Set<string>();
  for (const [i, c] of changes.entries()) {
    const line = c.line ?? i + 1, r = rows.get(c.id), bad = (message: string) => errors.push({ line, message });
    if (!c.text.trim() && !c.desc?.trim()) continue;
    if (!r) { bad('This row does not match anything on your menu. Download a fresh file and copy your text into it.'); continue; }
    const text = c.text.trim() || r.text, desc = r.kind === 'dish' ? c.desc?.trim() || r.desc : '', max = r.kind === 'screen' ? 400 : 80;
    if (seen.has(r.id)) bad(`“${r.en}” is in the file twice.`);
    else if (!text) bad(`“${r.en}” needs a translated name before its description.`);
    else if (text.length > max || desc.length > 300) bad(`The translation of “${r.en.slice(0, 40)}” is too long.`);
    else if (r.kind === 'screen' && blanks(text) !== blanks(r.en)) bad(`Keep the same words in { } as the English text: “${r.en.slice(0, 60)}”.`);
    else if (text !== r.text || desc !== r.desc || (o.approved && !r.approved)) good.push({ row: r, text, desc });
    seen.add(r.id);
  }
  if (o.apply) {
    if (errors.length) throw new AppError('ROWS_WRONG', 'Some rows need fixing first.', 409, errors);
    for (const g of good) {
      if (g.row.kind === 'screen') await q.query('insert into ui_texts(business_id, lang, key, text, approved) values ($1,$2,$3,$4,$5) on conflict (business_id, lang, key) do update set text = excluded.text, approved = excluded.approved', [u.businessId, lang, g.row.id, g.text, o.approved]);
      else await q.query('insert into translations(business_id, entity_id, lang, name, description, approved) values ($1,$2,$3,$4,$5,$6) on conflict (entity_id, lang) do update set name = excluded.name, description = excluded.description, approved = excluded.approved', [u.businessId, g.row.id, lang, g.text, g.desc, o.approved]);
    }
    if (good.length) { await audit(q, u, o.approved ? 'translations.approved' : 'translations.drafts_saved', { name: `${LANGUAGES[lang].name}: ${good.length}` }); await notify(q, u.businessId); }
  }
  return { changed: good.length, errors, sample: good.slice(0, 8).map(g => ({ en: g.row.en, text: g.text })) };
}
