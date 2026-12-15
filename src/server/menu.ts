import type { Q } from './db';
import { screenTexts } from './translate';
import type { Key } from '../lib/i18n';

export type Option = { id: string; name: string; nameEn: string; price: number; available: boolean; allergens: string[] };
export type Group = { id: string; name: string; min: number; max: number; options: Option[] };
export type Dish = {
  id: string; categoryId: string; name: string; nameEn: string; names: string[]; description: string; price: number; emoji: string; tags: string[];
  available: boolean; allergens: string[]; crossContact: string[]; freeFrom: string[]; approved: boolean; approvedAt: string | null; groups: Group[];
};
export type Menu = {
  business: { id: string; name: string; status: string };
  location: { id: string; name: string; address: string; phone: string; currency: string; languages: string[]; feeBp: number; accepting: boolean; posMode: string; timezone: string; allergenLangs: string[] };
  rates: Record<'cash' | 'card' | 'wallet' | 'bank', number>;
  categories: { id: string; name: string; kind: string }[];
  dishes: Dish[];
  aiOn?: boolean;
  texts: Partial<Record<Key, string>>;
};

export async function loadRates(q: Q, locationId: string) {
  const { rows } = await q.query(
    `select distinct on (payment_type) payment_type, rate_bp from tax_rates
     where location_id = $1 and effective_from <= app_today() order by payment_type, effective_from desc`, [locationId]);
  const r = { cash: 0, card: 0, wallet: 0, bank: 0 } as Menu['rates'];
  for (const x of rows) r[x.payment_type as keyof typeof r] = x.rate_bp;
  return r;
}

export async function loadMenu(q: Q, lang: string): Promise<Menu> {
  const b = (await q.query('select id, name, status, service_open(businesses) as open from businesses')).rows[0];
  const l = (await q.query('select * from locations order by name limit 1')).rows[0];
  const cats = (await q.query(
    `select c.id, c.kind, coalesce(t.name, c.name) as name from categories c left join translations t on t.entity_id = c.id and t.lang = $1 and t.approved
     where c.location_id = $2 order by c.sort, c.name`, [lang, l.id])).rows;
  const dishes = (await q.query(
    `select d.*, d.name as name_en, t.name as t_name, t.description as t_desc,
       (select coalesce(array_agg(x.name), '{}') from translations x where x.entity_id = d.id and x.approved) as all_names
     from dishes d left join translations t on t.entity_id = d.id and t.lang = $1 and t.approved
     where not d.archived order by d.sort, d.name`, [lang])).rows;
  const groups = (await q.query(
    `select g.*, coalesce(t.name, g.name) as label from modifier_groups g left join translations t on t.entity_id = g.id and t.lang = $1 and t.approved order by g.sort`, [lang])).rows;
  const opts = (await q.query(
    `select o.*, coalesce(t.name, o.name) as label from modifier_options o left join translations t on t.entity_id = o.id and t.lang = $1 and t.approved order by o.sort`, [lang])).rows;
  return {
    business: { id: b.id, name: b.name, status: b.status }, texts: await screenTexts(q, lang),
    location: { id: l.id, name: l.name, address: l.address, phone: l.phone, currency: l.currency, languages: l.languages, feeBp: l.service_fee_bp, accepting: l.accepting_orders && b.open, posMode: l.pos_mode, timezone: l.timezone, allergenLangs: l.allergen_langs },
    rates: await loadRates(q, l.id),
    categories: cats,
    dishes: dishes.map(d => ({
      id: d.id, categoryId: d.category_id, name: d.t_name ?? d.name_en, nameEn: d.name_en, names: [d.name_en, ...d.all_names],
      description: d.t_desc || d.description, price: d.price_minor, emoji: d.emoji, tags: d.tags, available: d.available,
      allergens: d.allergens, crossContact: d.cross_contact, freeFrom: d.free_from,
      approved: d.approved_version === d.recipe_version, approvedAt: d.approved_at,
      groups: groups.filter(x => x.dish_id === d.id).map(x => ({
        id: x.id, name: x.label, min: x.min_pick, max: x.max_pick,
        options: opts.filter(o => o.group_id === x.id).map(o => ({ id: o.id, name: o.label, nameEn: o.name, price: o.price_minor, available: o.available, allergens: o.allergens })),
      })),
    })),
  };
}
