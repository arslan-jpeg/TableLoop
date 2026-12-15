// Creates the database, applies migrations and adds fictional demo data.
import fs from 'node:fs';
import path from 'node:path';
import pg from 'pg';
import { hashSecret, newToken } from './crypto';

const conn = { host: process.env.DB_HOST ?? '127.0.0.1', port: Number(process.env.DB_PORT ?? 54329), user: 'postgres', password: process.env.DB_ADMIN_PASSWORD ?? 'local-dev-only' };

export async function setup(database: string, opts: { reset?: boolean; seed?: boolean } = {}) {
  if (!/^[a-z_]+$/.test(database)) throw new Error('Unexpected database name.');
  if (opts.reset && !/_(demo|test)$/.test(database)) throw new Error('Reset only works on databases ending in _demo or _test.');
  const root = new pg.Client({ ...conn, database: 'postgres' });
  await root.connect();
  const pw = process.env.DB_APP_PASSWORD ?? 'local-dev-only';
  if (!(await root.query(`select 1 from pg_roles where rolname = 'tableloop_app'`)).rowCount) await root.query(`create role tableloop_app login password ${root.escapeLiteral(pw)}`);
  if (opts.reset) await root.query(`drop database if exists ${database} with (force)`);
  if (!(await root.query('select 1 from pg_database where datname = $1', [database])).rowCount) await root.query(`create database ${database}`);
  await root.end();

  const c = new pg.Client({ ...conn, database });
  await c.connect();
  await c.query('create table if not exists schema_migrations (name text primary key, applied_at timestamptz not null default now())');
  const dir = path.join(process.cwd(), 'db/migrations');
  for (const f of fs.readdirSync(dir).filter(x => x.endsWith('.sql')).sort()) {
    if ((await c.query('select 1 from schema_migrations where name = $1', [f])).rowCount) continue;
    await c.query('begin');
    try {
      await c.query(fs.readFileSync(path.join(dir, f), 'utf8'));
      await c.query('insert into schema_migrations(name) values ($1)', [f]);
      await c.query('commit');
    } catch (e) { await c.query('rollback'); throw e; }
  }
  if (opts.seed) {
    await c.query('begin');
    if (!(await c.query('select 1 from businesses limit 1')).rowCount) await seed(c);
    // Also upgrades demo data made before stage 2.
    if (!(await c.query('select 1 from points_catalog_items limit 1')).rowCount) await c.query(
      `insert into points_catalog_items(business_id, dish_id, points) select d.business_id, d.id, v.points from dishes d join (values ('Sweet Lassi', 15), ('Shahi Kheer', 30), ('Chicken Karahi', 80)) v(name, points) on v.name = d.name`);
    await c.query('commit');
  }
  await c.end();
}

// category, emoji, name, Urdu name, description, rupees, tags, contains, may contain, free from, approved, available
type D = [number, string, string, string, string, number, string, string, string, string, boolean?, boolean?];
const CATS: [string, string, string][] = [['Starters', 'اسٹارٹر', 'starter'], ['Grill', 'گرل', 'main'], ['Mains', 'مین کورس', 'main'], ['Breads & sides', 'نان اور سائیڈز', 'other'], ['Desserts & drinks', 'میٹھا اور مشروبات', 'other']];
const DISHES: D[] = [
  [0, '🍢', 'Chicken Malai Skewers', 'چکن ملائی سیخ', 'Tender chicken in a creamy marinade, finished over charcoal.', 690, 'chicken bbq mild starter', 'dairy', '', '', false],
  [0, '🥟', 'Vegetable Samosa', 'سبزی سموسہ', 'Two crisp pastries with spiced potato and peas.', 220, 'vegetarian starter', 'gluten', 'nuts', ''],
  [0, '🍤', 'Crispy Prawns', 'کرسپی جھینگے', 'Golden prawns from our shared fryer, with lemon.', 980, 'fish starter', 'shellfish gluten', 'fish', ''],
  [0, '🥗', 'Garden Chaat', 'گارڈن چاٹ', 'Chickpeas, yogurt, tamarind and crunchy toppings.', 340, 'vegetarian salad starter popular', 'dairy gluten', '', ''],
  [0, '🍲', 'Hot & Sour Soup', 'ہاٹ اینڈ سار سوپ', 'Peppery broth with chicken and vegetables.', 380, 'chicken soup spicy starter', 'egg soy', 'gluten', ''],
  [1, '🍗', 'Grilled Lemon Chicken', 'گرلڈ لیمن چکن', 'Half chicken with lemon, garlic and herbs. Served with salad.', 1150, 'chicken bbq mild popular', '', '', 'gluten dairy nuts'],
  [1, '🔥', 'Chicken Tikka', 'چکن تکہ', 'Leg piece in red chilli and yogurt, charred on the grill.', 720, 'chicken bbq spicy popular', 'dairy', '', 'gluten'],
  [1, '🥩', 'Beef Seekh Kebab', 'بیف سیخ کباب', 'Four hand-minced kebabs with mint chutney.', 890, 'beef bbq spicy', 'egg', 'gluten', ''],
  [1, '🍖', 'Mutton Chops', 'مٹن چانپ', 'Slow-marinated chops finished over coals.', 1890, 'mutton bbq', '', 'dairy', 'gluten'],
  [1, '🐟', 'Grilled River Fish', 'گرلڈ مچھلی', 'Whole fish with ajwain and lime.', 1650, 'fish bbq mild', 'fish', '', 'gluten', true, false],
  [2, '🍛', 'Chicken Karahi', 'چکن کڑاہی', 'Tomato, ginger and green chilli. Serves two.', 1490, 'chicken spicy popular', '', 'dairy', 'gluten'],
  [2, '🍚', 'Chicken Biryani', 'چکن بریانی', 'Layered basmati with saffron and raita.', 650, 'chicken rice spicy popular', 'dairy', 'nuts', 'gluten'],
  [2, '🍔', 'Breaded Chicken Burger', 'چکن برگر', 'Crumbed fillet, slaw and house sauce in a soft bun.', 780, 'chicken mild', 'gluten egg', 'sesame', ''],
  [2, '🥘', 'Beef Nihari', 'بیف نہاری', 'Overnight shank stew with ginger and lemon.', 990, 'beef spicy', 'gluten', '', ''],
  [2, '🫘', 'Daal Makhni', 'دال مکھنی', 'Black lentils simmered with butter and cream.', 540, 'vegetarian mild', 'dairy', '', 'gluten'],
  [2, '🧀', 'Palak Paneer', 'پالک پنیر', 'Spinach and fresh cheese with garlic.', 690, 'vegetarian mild', 'dairy', 'nuts', 'gluten'],
  [3, '🫓', 'Butter Naan', 'بٹر نان', 'Tandoor bread brushed with butter.', 90, 'bread vegetarian mild', 'gluten dairy', '', ''],
  [3, '🌾', 'Tandoori Roti', 'تندوری روٹی', 'Plain whole-wheat bread.', 50, 'bread vegetarian mild', 'gluten', 'dairy', ''],
  [3, '🍟', 'Masala Fries', 'مصالحہ فرائز', 'Tossed in chaat masala. Cooked in a shared fryer.', 320, 'vegetarian spicy', '', 'gluten shellfish', ''],
  [3, '🍚', 'Steamed Basmati', 'ابلے چاول', 'Fluffy long-grain rice.', 260, 'rice vegetarian mild', '', '', 'gluten dairy nuts'],
  [4, '🍮', 'Shahi Kheer', 'شاہی کھیر', 'Chilled rice pudding with pistachio and cardamom.', 320, 'dessert vegetarian popular', 'dairy nuts', '', 'gluten'],
  [4, '🍨', 'Pistachio Kulfi', 'پستہ قلفی', 'Dense frozen milk with roasted pistachio.', 280, 'dessert vegetarian', 'dairy nuts', '', 'gluten'],
  [4, '🥛', 'Sweet Lassi', 'میٹھی لسی', 'Thick churned yogurt, lightly sweet.', 240, 'drink vegetarian popular', 'dairy', '', 'gluten'],
  [4, '🍋', 'Mint Lemonade', 'پودینہ لیموں پانی', 'Fresh lemon, mint and crushed ice.', 220, 'drink vegetarian', '', '', 'gluten dairy nuts'],
];
type Opt = [string, string, number, string?, boolean?];

async function seed(c: pg.Client) {
  const one = async (sql: string, p: unknown[]) => (await c.query(sql, p)).rows[0];
  const list = (s: string) => s.split(' ').filter(Boolean);
  await c.query(`insert into plans(id, name, price_minor, max_tables) values ('starter','Starter',500000,15),('growth','Growth',1000000,40),('pro','Pro',2000000,150)`);
  const pw = await hashSecret('demo1234');
  await c.query(`insert into users(name, email, pw_hash, role) values ('Platform Operator','platform@tableloop.test',$1,'platform')`, [pw]);

  const make = async (name: string, city: string, domain: string, tables: number, dishes: D[]) => {
    const b = (await one(`insert into businesses(name, city, plan_id, trial_ends) values ($1,$2,'growth', current_date + 30) returning id`, [name, city])).id;
    const l = (await one(`insert into locations(business_id, name, address, phone, setup_done) values ($1,$2,$3,'+92 300 0000000','{hidden}') returning id`, [b, name, `Demo address, ${city}`])).id;
    const urdu = (id: string, n: string) => c.query(`insert into translations(business_id, entity_id, lang, name) values ($1,$2,'ur',$3)`, [b, id, n]);
    for (const [p, r] of [['cash', 1600], ['card', 800], ['wallet', 800], ['bank', 800]])
      await c.query(`insert into tax_rates(business_id, location_id, payment_type, rate_bp, effective_from) values ($1,$2,$3,$4,'2026-07-01')`, [b, l, p, r]);
    for (let i = 1; i <= tables; i++) await c.query('insert into tables(business_id, location_id, label, token) values ($1,$2,$3,$4)', [b, l, String(i), newToken()]);
    let owner = '';
    for (const [role, n, pin] of [['owner', 'Ayesha', ''], ['manager', 'Bilal', '1111'], ['cashier', 'Sana', '2222'], ['waiter', 'Hamza', '3333'], ['kitchen', 'Chef Tariq', '4444']]) {
      const u = await one('insert into users(business_id, name, email, pw_hash, pin_hash, role) values ($1,$2,$3,$4,$5,$6) returning id', [b, n, `${role}@${domain}.test`, pw, pin ? await hashSecret(pin) : null, role]);
      if (role === 'owner') owner = u.id;
    }
    const cats: string[] = [];
    for (const [i, [en, ur, kind]] of CATS.entries()) {
      const id = (await one('insert into categories(business_id, location_id, name, sort, kind) values ($1,$2,$3,$4,$5) returning id', [b, l, en, i, kind])).id;
      await urdu(id, ur);
      cats.push(id);
    }
    const ids: Record<string, string> = {};
    for (const [i, [cat, emoji, n, ur, desc, rs, tags, al, cr, fr, ok = true, av = true]] of dishes.entries()) {
      ids[n] = (await one(
        `insert into dishes(business_id, category_id, name, description, price_minor, emoji, tags, allergens, cross_contact, free_from, available, sort, approved_version, approved_by, approved_at)
         values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15) returning id`,
        [b, cats[cat], n, desc, rs * 100, emoji, list(tags), list(al), list(cr), list(fr), av, i, ok ? 1 : null, ok ? owner : null, ok ? new Date() : null])).id;
      await urdu(ids[n], ur);
    }
    const group = async (dish: string, n: string, ur: string, min: number, max: number, opts: Opt[]) => {
      if (!ids[dish]) return;
      const g = (await one('insert into modifier_groups(business_id, dish_id, name, min_pick, max_pick) values ($1,$2,$3,$4,$5) returning id', [b, ids[dish], n, min, max])).id;
      await urdu(g, ur);
      for (const [i, [on, our, rs, al = '', av = true]] of opts.entries()) {
        const o = await one('insert into modifier_options(business_id, group_id, name, price_minor, allergens, available, sort) values ($1,$2,$3,$4,$5,$6,$7) returning id', [b, g, on, rs * 100, list(al), av, i]);
        await urdu(o.id, our);
      }
    };
    await group('Grilled Lemon Chicken', 'Sauce', 'چٹنی', 0, 1, [['Lemon herb', 'لیمن ہرب', 0], ['Soy glaze', 'سویا گلیز', 60, 'gluten soy'], ['Garlic cream', 'گارلک کریم', 80, 'dairy']]);
    for (const d of ['Chicken Tikka', 'Chicken Karahi', 'Beef Seekh Kebab']) await group(d, 'Spice level', 'مرچ کی مقدار', 1, 1, [['Mild', 'ہلکی', 0], ['Medium', 'درمیانی', 0], ['Hot', 'تیز', 0]]);
    await group('Breaded Chicken Burger', 'Extras', 'اضافی', 0, 3, [['Cheese', 'پنیر', 90, 'dairy'], ['Extra fillet', 'اضافی چکن', 320, 'gluten egg'], ['Jalapeños', 'ہری مرچ', 60, '', false]]);
    await group('Chicken Biryani', 'Portion', 'مقدار', 1, 1, [['Single', 'سنگل', 0], ['Double', 'ڈبل', 450]]);
  };
  await make('Olive Table', 'Multan', 'olive', 12, DISHES);
  await make('Saffron Yard', 'Lahore', 'saffron', 6, DISHES.slice(5, 14));
}
