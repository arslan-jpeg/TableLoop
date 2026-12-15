// Sends the test questions to the real AI service. This costs money, so it needs --yes.
// Usage: ASSISTANT_AI=on ANTHROPIC_API_KEY=... npm run eval:ai -- --yes
import Anthropic from '@anthropic-ai/sdk';
import { CASES } from '../tests/menu-questions';
// @ts-ignore plain JavaScript helper
import { startPg } from './pg.mjs';

process.env.DB_NAME = 'tableloop_test';
const { aiModel, aiReady, cost, read, render, worstQuestion } = await import('../src/server/assistant-ai');
const most = (worstQuestion() * CASES.length) / 1e6;
if (!aiReady()) { console.error('AI help is off. Set ASSISTANT_AI=on and a supported ASSISTANT_MODEL first.'); process.exit(1); }
if (!process.argv.includes('--yes')) { console.error(`This sends ${CASES.length} fictional questions to ${aiModel()}. It cannot cost more than $${most.toFixed(2)} and normally costs far less. Add "-- --yes" to run it.`); process.exit(1); }

const { setup } = await import('../src/server/setup');
const { adminTx, closeDb, tenantTx } = await import('../src/server/db');
const { loadMenu } = await import('../src/server/menu');
const stop = await startPg();
await setup('tableloop_test', { reset: true, seed: true });
const id = await adminTx(async q => (await q.query(`select id from businesses where name = 'Olive Table'`)).rows[0].id as string);
const client = new Anthropic(), spent = { input: 0, output: 0, pending: false };
let bad = 0;
for (const c of CASES) {
  const menu = await tenantTx(id, q => loadMenu(q, c.lang ?? 'en')), ids = (n: string[] = []) => n.map(x => menu.dishes.find(d => d.nameEn === x)!.id);
  const problems: string[] = [];
  try {
    const r = await read(client, menu, c.q, ids(c.before), spent), a = r && render(r, menu, c.lang ?? 'en');
    if (r && !a && c.only?.length !== 0) problems.push('no usable answer');
    if (!r) problems.push('refused or did not finish');
    for (const x of ids(c.not)) if (a?.dishIds.includes(x)) problems.push(`showed ${menu.dishes.find(d => d.id === x)!.nameEn}`);
    // An allergy question read as anything else loses the recorded facts, so it counts as a failure.
    if (/allerg/i.test(c.about) && r?.intent !== 'allergy') problems.push(`allergy read as ${r?.intent}`);
  } catch (e) { problems.push((e as Error).name); if (e instanceof Anthropic.AuthenticationError) { console.error('The key was not accepted.'); bad = 1; break; } }
  if (problems.length) bad++;
  console.log(`${problems.length ? 'CHECK' : 'ok   '}  ${c.q}${problems.length ? `  → ${problems.join(', ')}` : ''}`);
}
console.log(`\n${bad} of ${CASES.length} need a look. Cost about $${(cost(spent.input, spent.output) / 1e6).toFixed(3)}.`);
await closeDb(); await stop(); process.exit(bad ? 1 : 0);
