// Free, offline menu assistant. It reads the restaurant's live menu on every question,
// so it needs no training, internet or paid AI. It never invents dishes, prices or allergen facts.
import type { Dish, Menu, Option } from './menu';
import { translate, type Key } from '../lib/i18n';

/** `sure` is false when the question was only partly understood. Only then may the optional AI be asked. */
export type Answer = { text: string; dishIds: string[]; askStaff: boolean; sure: boolean };

const TOPICS: Record<string, string[]> = {
  chicken: ['chicken', 'murgh', 'murghi', 'murg', 'چکن', 'مرغ', 'مرغی'],
  beef: ['beef', 'gaye', 'بیف', 'گائے'],
  mutton: ['mutton', 'lamb', 'goat', 'bakra', 'مٹن', 'بکرا', 'بکرے'],
  fish: ['fish', 'machli', 'machhli', 'seafood', 'prawn', 'prawns', 'jheenga', 'مچھلی', 'جھینگا'],
  rice: ['rice', 'chawal', 'biryani', 'pulao', 'چاول', 'بریانی', 'پلاؤ'],
  bread: ['naan', 'nan', 'roti', 'bread', 'paratha', 'نان', 'روٹی', 'پراٹھا'],
  dessert: ['dessert', 'desserts', 'sweet', 'meetha', 'mithai', 'میٹھا', 'میٹھے', 'ڈیزرٹ'],
  drink: ['drink', 'drinks', 'beverage', 'juice', 'lassi', 'chai', 'tea', 'sharbat', 'مشروب', 'لسی', 'چائے', 'جوس'],
  starter: ['starter', 'starters', 'appetizer', 'appetizers', 'snack', 'اسٹارٹر'],
  soup: ['soup', 'سوپ'], salad: ['salad', 'سلاد'], bbq: ['bbq', 'barbecue', 'tikka', 'kebab', 'kabab', 'grill', 'grilled', 'کباب', 'تکہ'],
};
const MEAT = ['meat', 'gosht', 'گوشت'], MEAT_TAGS = ['chicken', 'beef', 'mutton', 'fish'];
const VEG = ['vegetarian', 'vegetarians', 'veg', 'vegetable', 'vegetables', 'sabzi', 'sabzee', 'meatless', 'سبزی', 'سبزیوں'];
const SPICY = ['spicy', 'spice', 'hot', 'teekha', 'teekhi', 'tikha', 'mirch', 'mirchi', 'تیکھا', 'مرچ', 'مرچوں'];
const MILD = ['mild', 'halka', 'halki', 'ہلکا', 'ہلکی', 'kids', 'kid', 'child', 'children', 'bachon', 'bachay', 'بچوں'], LESS = ['less', 'least', 'kam', 'کم'];
const POPULAR = ['popular', 'best', 'good', 'tasty', 'achha', 'recommend', 'recommended', 'suggest', 'famous', 'special', 'mashhoor', 'acha', 'مقبول', 'مشہور', 'بہترین', 'خاص'];
const CHEAP = ['cheap', 'cheapest', 'budget', 'sasta', 'sasti', 'سستا', 'سستی'];
const ALLERGENS: Record<string, string[]> = {
  gluten: ['gluten', 'wheat', 'coeliac', 'celiac', 'gandum', 'گلوٹن', 'گندم'],
  dairy: ['dairy', 'milk', 'lactose', 'doodh', 'cheese', 'cream', 'دودھ', 'ڈیری'],
  nuts: ['nut', 'nuts', 'peanut', 'peanuts', 'almond', 'almonds', 'cashew', 'cashews', 'pistachio', 'badam', 'kaju', 'pista', 'میوہ', 'بادام', 'کاجو', 'مونگ'],
  egg: ['egg', 'eggs', 'anda', 'انڈا', 'انڈے'], shellfish: ['shellfish'], sesame: ['sesame', 'til', 'تل'], soy: ['soy', 'soya', 'سویا'],
};
const FISH = ['fish', 'machli', 'machhli', 'seafood', 'مچھلی'], PRAWN = ['prawn', 'prawns', 'shrimp', 'jheenga', 'seafood', 'جھینگا'];
const ALLERGY = ['allergy', 'allergic', 'allergies', 'allergen', 'allergens', 'intolerant', 'intolerance', 'الرجی'];
const CONTAIN = ['safe', 'contain', 'contains', 'free'];
// Facts this menu does not record. Guessing would be worse than asking.
const NOT_RECORDED = ['halal', 'haram', 'vegan', 'calorie', 'calories', 'keto', 'diabetic', 'diabetes', 'alcohol', 'msg', 'organic', 'حلال', 'حرام', 'کیلوریز', 'شوگر'];
const DESCRIBE = ['ingredient', 'ingredients', 'describe', 'about', 'made', 'inside', 'andar', 'ajza', 'اجزا', 'بارے'];
const IT = ['it', 'this', 'that', 'these', 'those', 'them', 'isme', 'ismein', 'iss', 'yeh', 'ye', 'اس', 'یہ', 'ان'];
const WIDER = ['dishes', 'anything', 'something', 'else', 'other', 'options', 'menu', 'kuch', 'کچھ', 'ڈشیں'];
const STOP = new Set(('u whats liye konsa kaunsa sab a an and any are at be but can could do does dish dishes don for food from get give have i in is item items like khana kha khata khati khate kitna kitne kitni ka ke ki kya koi ko hai hain ho how hota hoti mein me much menu mujhe my of on one or order please price show so some something anything else other options tell t the there to under below want we what which who with would you your ' +
  'aap pass paas chahiye wala wali wale se batao bata dikhao eat nahi nahin not no non without bina baghair pasand rupees hum main mera meri kuch aur ' +
  'کیا آپ کے پاس کی ہے ہیں ہو کا کوئی میں مجھے ڈش ڈشیں کچھ سے والا والی اور سب روپے نہیں بغیر کو کھاتا کھاتی کھاتے پسند چاہیے بتائیں کتنے کتنی قیمت کون سی سا').split(' '));

const words = (s: string) => s.toLowerCase().normalize('NFKC').replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ').trim().split(/\s+/).filter(Boolean);
function near(a: string, b: string) { // one typo allowed in longer words
  if (a === b) return true;
  if (a.length < 5 || b.length < 5 || Math.abs(a.length - b.length) > 1) return false;
  let i = 0; while (i < a.length && a[i] === b[i]) i++;
  return a.slice(i + 1) === b.slice(i + 1) || a.slice(i) === b.slice(i + 1) || a.slice(i + 1) === b.slice(i)
    || (a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2) === b.slice(i + 2));
}
const hit = (ws: string[], list: string[]) => ws.some(w => list.some(x => near(w, x)));
const has = (ws: string[], list: string[]) => ws.some(w => list.includes(w));
// Dish words that belong to a wider topic but usually mean one dish.
const SPECIFIC = ['biryani', 'pulao', 'lassi', 'tikka', 'chai', 'paratha', 'بریانی', 'پلاؤ', 'لسی', 'تکہ', 'چائے', 'پراٹھا'];
const KNOWN = [...Object.values(TOPICS).flat(), ...MEAT, ...VEG, ...SPICY, ...MILD, ...LESS, ...POPULAR, ...CHEAP, ...ALLERGY, ...CONTAIN, ...DESCRIBE, ...IT, ...Object.values(ALLERGENS).flat()];

/** The words a guest is ruling out: "no beef", "without onion", "gosht nahi khata", "مرچ کے بغیر". */
function negated(ws: string[]) {
  const out: string[] = [], skip = new Set(['eat', 'any', 'like', 'want', 'have', 'the', 'a', 'ke', 'ki', 'ka', 'کے', 'کی', 'کا', 'too', 'very', 'be', 'made', 'with', 't']);
  ws.forEach((w, i) => {
    if (['no', 'not', 'non', 'without', 'don', 'avoid', 'except'].includes(w)) {
      let j = i + 1; while (j < ws.length && skip.has(ws[j])) j++;
      if (ws[j]) out.push(ws[j]);
    }
    if (['bina', 'baghair', 'بغیر'].includes(w) || (['nahi', 'nahin', 'نہیں'].includes(w) && /^(kha|chah|pasand|کھا|چاہ|پسند)/.test(ws[i + 1] ?? ''))) {
      let j = i - 1; while (j >= 0 && skip.has(ws[j])) j--;
      if (ws[j]) out.push(ws[j]);
    }
  });
  return out;
}

type Say = (k: Key, v?: Record<string, string>) => string;

/** The only place allergen statements are written. Every sentence comes from an approved record or says it is not verified. */
export function allergyAnswer(menu: Menu, lang: string, dishes: Dish[], allergens: string[], picked: Option[] = [], mode: 'each' | 'list' = 'each'): Answer {
  // Allergen wording in another language is used only after the restaurant has had it checked.
  const checked = lang === 'en' || menu.location.allergenLangs.includes(lang), l = checked ? lang : 'en';
  const say: Say = (k, v) => translate(l, k, v), name = (x: { name: string; nameEn: string }) => (checked ? x.name : x.nameEn);
  const g = (a: string) => say(`g_${a}` as Key);
  const statement = (d: Dish, a: string) => {
    const v = { dish: name(d), a: g(a) };
    const line = !d.approved ? say('a_unknown', v)
      : d.allergens.includes(a) ? say('a_contains', v)
      : d.crossContact.includes(a) ? say('a_trace', v)
      : d.freeFrom.includes(a) ? say('a_free', v)
      : say('a_unknown', v);
    const own = d.groups.flatMap(x => x.options), mine = picked.filter(o => own.some(x => x.id === o.id));
    const opts = mine.length
      ? mine.map(o => say(o.allergens.includes(a) ? 'a_option' : 'a_optunknown', { option: name(o), a: v.a }))
      : own.filter(o => o.available && o.allergens.includes(a)).map(o => say('a_option', { option: name(o), a: v.a }));
    return [line, ...opts].join(' ');
  };
  const list = allergens.map(g).join(', ');
  const lines = !dishes.length ? [say('a_pickdish', { a: list })]
    // Never shorten this list: a hidden dish could be the unsafe one.
    : [mode === 'list' ? say('a_freelist', { a: list }) : dishes.length > 1 ? say('a_which') : '', ...dishes.map(d => allergens.map(a => statement(d, a)).join(' '))];
  return { text: [checked ? '' : translate(lang, 'a_english'), ...lines, say('a_confirm')].filter(Boolean).join('\n'), dishIds: dishes.map(d => d.id), askStaff: true, sure: true };
}

export const describeAnswer = (lang: string, dishes: Dish[]): Answer => ({
  text: [...dishes.map(d => `${d.name}: ${d.description}`), translate(lang, 'a_notfull')].join('\n'), dishIds: dishes.map(d => d.id), askStaff: true, sure: true,
});

export function answer(question: string, menu: Menu, lang: string, previous: string[] = []): Answer {
  const say: Say = (k, v) => translate(lang, k, v);
  const ws = words(question), no = negated(ws);
  const live = menu.dishes.filter(d => d.available);
  const text = (d: Dish) => words([...d.names, d.description, ...d.tags, menu.categories.find(c => c.id === d.categoryId)?.name ?? ''].join(' '));
  const isTopic = (d: Dish, t: string) => d.tags.includes(t) || hit(text(d), TOPICS[t]);
  // "Desserts & drinks" does not make lemonade a dessert, so a mixed category counts only when nothing else matches.
  const exact = (d: Dish, t: string) => d.tags.includes(t) || hit(words([...d.names, d.description].join(' ')), TOPICS[t]);
  const find = (ts: string[]) => {
    for (const is of [exact, isTopic]) {
      const all = live.filter(d => ts.every(t => is(d, t)));
      if (all.length) return all;
      const any = live.filter(d => ts.some(t => is(d, t))); // "beef or mutton", "a naan and a lassi"
      if (any.length) return any;
    }
    return [];
  };
  let topics = Object.entries(TOPICS).filter(([, list]) => hit(ws.filter(w => !no.includes(w)), list)).map(([k]) => k);
  const avoid = Object.entries(TOPICS).filter(([, list]) => hit(no, list)).map(([k]) => k);
  const free = ws.filter(w => !STOP.has(w) && !/^\d+$/.test(w) && w !== 'rs' && w !== 'pkr' && !KNOWN.some(k => near(w, k)));

  // A dish named in full, such as "lemon chicken", beats the general topic.
  const matches = menu.dishes.map(d => {
    const score = Math.max(...d.names.map(n => { const nw = words(n).filter(w => !STOP.has(w)); return nw.length ? nw.filter(w => ws.some(x => near(x, w))).length / nw.length : 0; }));
    return { d, score };
  }).filter(x => x.score >= 0.66).sort((a, b) => b.score - a.score);
  const named = matches.filter(x => x.d.available).map(x => x.d), best = named.length ? matches.find(x => x.d.available)!.score : 0;
  const soldOut = matches.filter(x => !x.d.available && x.score > best).map(x => x.d);
  const before = live.filter(d => previous.includes(d.id));

  /* ----- Allergy questions: only approved records, and never a guess ----- */
  const allergens = Object.entries(ALLERGENS).filter(([, list]) => hit(ws, list)).map(([k]) => k);
  if (hit(ws, ALLERGY)) {
    if (hit(ws, FISH)) allergens.push('fish');
    if (hit(ws, PRAWN) && !allergens.includes('shellfish')) allergens.push('shellfish');
    if (allergens.includes('fish') || allergens.includes('shellfish')) topics = topics.filter(t => t !== 'fish');
  }
  const at = ws.indexOf('free'), xFree = at > 0 && !STOP.has(ws[at - 1]) && !IT.includes(ws[at - 1]);
  const alsoFood = allergens.length === 1 && ['egg', 'dairy'].includes(allergens[0]); // "cheese naan" is not an allergy question
  const noMeat = hit(no, MEAT), noVeg = hit(no, VEG), meat = (hit(ws, MEAT) && !noMeat) || noVeg, veg = (hit(ws, VEG) && !noVeg) || noMeat;
  const suits = (d: Dish) => !avoid.some(t => exact(d, t)) && (!veg || d.tags.includes('vegetarian')) && (!meat || d.tags.some(t => MEAT_TAGS.includes(t)));
  const isAllergy = hit(ws, ALLERGY) || has(ws, ['safe', 'contain', 'contains']) || xFree
    || (allergens.length > 0 && (!alsoFood || has(ws, ['free']) || no.length > 0 || named.length > 0 || (before.length > 0 && has(ws, IT))));
  if (isAllergy) {
    // The wide match is used here on purpose: showing one dish too many is safer than hiding one.
    const all = live.filter(d => topics.length && topics.every(t => isTopic(d, t))), general = all.length || !topics.length ? all : live.filter(d => topics.some(t => isTopic(d, t)));
    const chosen = (d: Dish) => d.groups.flatMap(g => g.options).filter(o => [o.name, o.nameEn].some(n => { const nw = words(n); return nw.length > 0 && nw.every(w => ws.includes(w)); }));
    const rest = (a: Answer): Answer => hit(ws, NOT_RECORDED) ? { ...a, text: `${a.text}\n${say('a_rest')}` } : a;
    const clue = ws.filter(w => free.includes(w) || SPECIFIC.includes(w));
    const loose = (topics.length ? general : live).filter(d => d.names.some(n => words(n).some(x => clue.some(w => near(x, w)))));
    const subject = named.length ? named : soldOut.length ? [] : loose.length ? loose : general.length ? general : live.some(d => chosen(d).some(o => words(o.nameEn).length > 1)) ? live.filter(d => chosen(d).some(o => words(o.nameEn).length > 1)) : has(ws, WIDER) ? [] : before;
    if (!subject.length && soldOut.length) return { text: say('a_soldout', { dish: soldOut.map(d => d.name).join(', ') }), dishIds: [], askStaff: true, sure: true };
    if (subject.length || !allergens.length) {
      return rest(allergyAnswer(menu, lang, subject, allergens.length ? allergens : ['allergen'], subject.flatMap(chosen)));
    }
    const ok = live.filter(d => suits(d) && d.approved && allergens.every(a => d.freeFrom.includes(a) && !d.allergens.includes(a) && !d.crossContact.includes(a)));
    return rest(allergyAnswer(menu, lang, ok, allergens, [], 'list'));
  }

  const staffOnly: Answer = { text: say('a_norecord'), dishIds: [], askStaff: true, sure: true };
  if (hit(ws, NOT_RECORDED)) return staffOnly;
  if (soldOut.length) {
    const tags = soldOut[0].tags.filter(t => t in TOPICS && t !== 'bbq');
    return { text: say('a_soldout', { dish: soldOut[0].name }), dishIds: live.filter(d => d.tags.some(t => tags.includes(t))).slice(0, 3).map(d => d.id), askStaff: false, sure: true };
  }
  const about = named.length ? named.slice(0, 2) : has(ws, IT) ? before.slice(0, 2) : [];
  if (hit(ws, DESCRIBE) && about.length) return describeAnswer(lang, about);

  /* ----- Finding dishes ----- */
  const amount = /(?:(?:rs\.?|pkr|under|below|within)\s*(\d[\d,]*)|(\d[\d,]{2,}))(?![\d,]*\s*%)/i.exec(question.replace(/[۰-۹]/g, c => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(c))));
  const limit = amount ? Number((amount[1] ?? amount[2]).replace(/,/g, '')) * 100 : null;
  const mild = hit(ws, MILD) || hit(no, SPICY) || (hit(ws, SPICY) && has(ws, LESS)), spicy = hit(ws, SPICY) && !mild;
  const popular = hit(ws, POPULAR), cheap = hit(ws, CHEAP);
  // "Is the nihari spicy?" is about that dish, not a search.
  const asked = named.length ? named.slice(0, 2) : has(ws, IT) ? before.slice(0, 2) : [];
  if ((spicy || mild) && asked.length && !no.length && !topics.some(t => !asked.some(d => exact(d, t)))) {
    const line = (d: Dish) => say(d.tags.includes('spicy') ? 'a_isspicy' : d.tags.includes('mild') ? 'a_ismild' : 'a_spiceunknown', { dish: d.name });
    return { text: asked.map(line).join('\n'), dishIds: asked.map(d => d.id), askStaff: asked.some(d => !d.tags.some(t => t === 'spicy' || t === 'mild')), sure: true };
  }
  const filtered = topics.length > 0 || avoid.length > 0 || limit !== null || veg || meat || spicy || mild || popular || cheap;
  // Ruling out something the menu does not track, such as onion, needs a person.
  if (no.some(w => free.includes(w))) return staffOnly;

  const byTopic = topics.length ? find(topics) : [];
  const fromBefore = before.length > 0 && (cheap || popular || spicy || mild) && !topics.length && has(ws, [...IT, 'one', 'which', 'inme', 'inmein']);
  let list = named.length && !(byTopic.length > named.length && !free.length) ? named : topics.length ? byTopic : fromBefore ? before : live;
  const search = [...free, ...(alsoFood ? ws.filter(w => Object.values(ALLERGENS).flat().includes(w)) : [])]; // "cheese" on its own
  if (!topics.length && !named.length && search.length) {
    const f = live.filter(d => { const t = text(d); return search.some(w => t.some(x => near(x, w))); });
    if (f.length || !filtered) list = f;
  }
  if (!filtered && !named.length && !search.length) return { text: say('a_help'), dishIds: [], askStaff: false, sure: false };
  list = list.filter(suits);
  if (spicy || mild) list = list.filter(d => d.tags.includes('spicy') === spicy);
  if (limit !== null) list = list.filter(d => d.price <= limit);
  if (popular) list = list.filter(d => d.tags.includes('popular'));
  if (cheap) list = [...list].sort((a, b) => a.price - b.price);
  const more = list.length - 6;
  list = list.slice(0, 6);
  if (!list.length) return { text: say('a_none'), dishIds: [], askStaff: true, sure: false };
  const understood = free.every(w => menu.dishes.some(d => text(d).some(x => near(x, w))));
  return { text: say(popular ? 'a_popular' : 'a_found') + (more > 0 ? ` ${say('a_more', { n: String(more) })}` : ''), dishIds: list.map(d => d.id), askStaff: false, sure: understood };
}
