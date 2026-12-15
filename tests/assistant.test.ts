import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import Anthropic from '@anthropic-ai/sdk';
import { adminTx, closeDb, tenantTx } from '../src/server/db';
import { loadMenu, type Menu } from '../src/server/menu';
import { answer, type Answer } from '../src/server/assistant';
import { askMenu, redact, render } from '../src/server/assistant-ai';
import { CASES, type Case } from './menu-questions';

let A = '', B = '';
const menus: Record<string, Menu> = {};
beforeAll(async () => {
  await adminTx(async q => { const b = (await q.query('select id, name from businesses')).rows; A = b.find(x => x.name === 'Olive Table').id; B = b.find(x => x.name === 'Saffron Yard').id; });
  for (const l of ['en', 'ur']) menus[l] = await tenantTx(A, q => loadMenu(q, l));
});
afterAll(closeDb);
const id = (n: string) => { const d = menus.en.dishes.find(x => x.nameEn === n); if (!d) throw new Error(`No dish called ${n}`); return d.id; };
const shown = (a: Answer) => a.dishIds.map(i => menus.en.dishes.find(d => d.id === i)!.nameEn);

/** Every "free from" sentence must match an approved record exactly. */
function noFalsePromise(a: Answer) {
  for (const m of a.text.matchAll(/lists the standard (.+?) as free from (\w+)/g)) {
    const d = menus.en.dishes.find(x => x.nameEn === m[1])!, g = m[2];
    expect(d.approved && d.freeFrom.includes(g) && !d.allergens.includes(g) && !d.crossContact.includes(g), m[0]).toBe(true);
  }
  for (const d of menus.en.dishes.filter(x => !x.available)) expect(a.dishIds).not.toContain(d.id);
}
function check(c: Case, a: Answer) {
  noFalsePromise(a);
  const names = shown(a);
  for (const n of c.has ?? []) expect(names).toContain(n);
  for (const n of c.not ?? []) { id(n); expect(names).not.toContain(n); }
  if (c.only) expect([...names].sort()).toEqual([...c.only].sort());
  for (const s of c.says ?? []) expect(a.text).toContain(s);
  for (const s of c.never ?? []) expect(a.text).not.toContain(s);
  if (c.staff) expect(a.askStaff).toBe(true);
}

describe('menu questions, free assistant', () => {
  it.each(CASES.map(c => [`${c.about}: ${c.q}`, c] as const))('%s', (_n, c) => check(c, answer(c.q, menus[c.lang ?? 'en'], c.lang ?? 'en', (c.before ?? []).map(id))));
  it('makes no false promise for any dish, allergen and wording', () => {
    let promises = 0;
    for (const d of menus.en.dishes) for (const g of ['gluten', 'dairy', 'nuts', 'egg', 'soy', 'sesame', 'shellfish', 'fish', 'mustard']) for (const q of [`is the ${d.nameEn} ${g} free?`, `${d.nameEn} safe for ${g} allergy`, `${d.nameEn} without ${g} please, allergic`]) {
      const a = answer(q, menus.en, 'en'); noFalsePromise(a); promises += (a.text.match(/as free from/g) ?? []).length;
    }
    expect(promises).toBeGreaterThan(20); // the check above really looked at something
  });
  it('uses Urdu allergy wording only after the restaurant has had it checked', () => {
    const q = 'کیا چکن تکہ میں دودھ ہے؟', ok: Menu = { ...menus.ur, location: { ...menus.ur.location, allergenLangs: ['ur'] } };
    expect(answer(q, ok, 'ur').text).not.toContain('contains');
    expect(answer(q, ok, 'ur').text).toContain('چکن تکہ');
  });
});

/** A stand-in for the AI service. Nothing leaves this computer and nothing is charged. */
function fake(...replies: (object | number | 'hang')[]) {
  const sent: { body: string; json: Anthropic.MessageCreateParams }[] = [];
  const client = new Anthropic({ apiKey: 'test-only', maxRetries: 0, fetch: async (_u, init) => {
    const body = String(init?.body); sent.push({ body, json: JSON.parse(body) });
    const r = replies[Math.min(sent.length, replies.length) - 1];
    if (r === 'hang') throw new TypeError('connection lost');
    if (typeof r === 'number') return Response.json({ type: 'error', error: { type: 'api_error', message: 'x' } }, { status: r });
    return Response.json({ id: 'm', type: 'message', role: 'assistant', model: 'claude-opus-5-5', stop_sequence: null, usage: { input_tokens: 1000, output_tokens: 100 }, ...r });
  } });
  return { client, sent };
}
const reads = (intent: string, dishIds: string[] = [], allergens: string[] = [], optionIds: string[] = []) => ({ stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify({ intent, dishIds, optionIds, allergens }) }] });
const uses = (name: string, input: object) => ({ stop_reason: 'tool_use', content: [{ type: 'tool_use', id: 'tu_1', name, input }] });
const cap = (cents: number, business = A) => adminTx(async q => { await q.query('update businesses set ai_cap_cents = $2 where id = $1', [business, cents]); await q.query('delete from ai_usage'); });
const usage = () => adminTx(async q => (await q.query('select questions, failures, cost_micro as cost from ai_usage where business_id = $1', [A])).rows[0]);
const HARD = 'something light and elegant for my grandmother';

describe('optional AI', () => {
  beforeEach(async () => { vi.stubEnv('ASSISTANT_AI', 'on'); vi.stubEnv('ASSISTANT_MODEL', undefined); vi.spyOn(console, 'error').mockImplementation(() => {}); await cap(500); });
  it('is asked only when the free assistant is unsure, switched on and given a limit', async () => {
    const f = fake(reads('dishes', [id('Daal Makhni')]));
    for (const q of ['any chicken?', 'is the nihari gluten free?', 'is it halal?']) await askMenu(A, q, 'en', [], f.client);
    await cap(0); await askMenu(A, HARD, 'en', [], f.client);
    await cap(500); vi.stubEnv('ASSISTANT_AI', 'off'); await askMenu(A, HARD, 'en', [], f.client);
    vi.stubEnv('ASSISTANT_AI', 'on'); vi.stubEnv('ASSISTANT_MODEL', 'model-with-unknown-price'); await askMenu(A, HARD, 'en', [], f.client);
    expect(f.sent.length).toBe(0);
    vi.stubEnv('ASSISTANT_MODEL', undefined);
    expect(shown(await askMenu(A, HARD, 'en', [], f.client))).toEqual(['Daal Makhni']);
    expect(f.sent.length).toBe(1);
  });
  it('uses read-only tools on this menu, and records the exact cost', async () => {
    const f = fake(uses('search_menu', { query: 'daal' }), uses('get_item_details', { dishId: id('Daal Makhni') }), reads('dishes', [id('Daal Makhni')]));
    expect(shown(await askMenu(A, HARD, 'en', [], f.client))).toEqual(['Daal Makhni']);
    expect(f.sent[1].body).toContain('Daal Makhni');
    expect(await usage()).toEqual({ questions: 1, failures: 0, cost: 3 * (1000 * 4 + 100 * 20) });
  });
  it('drops invented, sold-out and other restaurants\' dishes', async () => {
    const other = await tenantTx(B, async q => (await q.query('select id from dishes limit 1')).rows[0].id);
    const f = fake(uses('get_item_details', { dishId: other }), reads('dishes', [other, 'made-up', id('Grilled River Fish')]));
    const a = await askMenu(A, HARD, 'en', [], f.client);
    expect(f.sent[1].body).toContain('No available dish has that ID');
    expect(a.dishIds).toEqual([]);
    expect(a.askStaff).toBe(true);
  });
  it('cannot make an allergy promise, even if the AI is wrong or tricked', () => {
    for (const d of menus.en.dishes) for (const g of ['gluten', 'nuts', 'fish', 'allergen'] as const) for (const intent of ['dishes', 'describe', 'allergy'] as const) {
      const a = render({ intent, dishIds: [d.id], optionIds: [], allergens: [g] }, menus.en, 'en');
      if (a) noFalsePromise(a);
      if (a && intent === 'allergy') expect(a.askStaff && a.text.includes('confirm with staff')).toBe(true);
    }
  });
  it('never sends phone numbers, emails or session details', async () => {
    expect(redact('call 0300 1234567 or +92-300-1234567 or me@x.com, ۰۳۰۰۱۲۳۴۵۶۷')).not.toMatch(/\d{3}|@|۳/);
    expect(redact('under Rs 1500 for 2')).toBe('under Rs 1500 for 2');
    const f = fake(reads('staff'));
    await askMenu(A, `${HARD}, whatsapp 0300 1234567`, 'en', [], f.client);
    expect(f.sent[0].body).not.toContain('1234567');
    expect(f.sent[0].body).not.toContain(A);
  });
  it('falls back to the free answer when the AI fails, refuses or keeps looping', async () => {
    const plain = answer(HARD, menus.en, 'en');
    for (const r of [[500], [429], ['hang' as const], [{ stop_reason: 'refusal', content: [] }], [{ stop_reason: 'max_tokens', content: [{ type: 'text', text: '{"intent"' }] }], [uses('search_menu', { query: '' })], [uses('delete_menu', {})]]) {
      const f = fake(...r);
      expect(await askMenu(A, HARD, 'en', [], f.client)).toEqual(plain);
      expect(f.sent.length).toBeLessThanOrEqual(4);
    }
    const u = await usage();
    expect(u.questions).toBe(7);
    expect(u.failures).toBe(7);
  });
  it('never passes the monthly limit, even with many guests at once', async () => {
    await cap(100); // $1.00
    const f = fake('hang'); // a lost connection is counted at its highest possible cost
    await Promise.all(Array.from({ length: 12 }, () => askMenu(A, HARD, 'en', [], f.client)));
    for (let i = 0; i < 12; i++) await askMenu(A, HARD, 'en', [], f.client);
    expect((await usage()).cost).toBeLessThanOrEqual(1_000_000);
    expect(f.sent.length).toBeGreaterThan(0);
    expect(f.sent.length).toBeLessThan(24);
  });
  it('lets only the platform operator change the limit', async () => {
    await expect(tenantTx(A, q => q.query('update businesses set ai_cap_cents = 99999'))).rejects.toThrow(/permission denied/);
    await cap(500, B);
    expect(await tenantTx(B, async q => (await q.query('select * from ai_usage where business_id = $1', [A])).rowCount)).toBe(0);
  });
});
