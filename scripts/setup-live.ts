// Prepares a real database: creates the tables, the plans and the first operator account. Safe to run again after every update.
// It needs a running PostgreSQL server and the settings in .env. It never adds demo data.
import { hashSecret } from '../src/server/crypto';
import { adminTx, closeDb } from '../src/server/db';
import { setup } from '../src/server/setup';
import { normalizeContact } from '../src/server/vault';

const e = process.env, problems: string[] = [], name = e.DB_NAME ?? '';
if (!name || /_(demo|test)$/.test(name)) problems.push('DB_NAME must be set, and must not end in _demo or _test.');
for (const k of ['DB_ADMIN_PASSWORD', 'DB_APP_PASSWORD']) if ((e[k] ?? '').length < 16 || e[k] === 'local-dev-only') problems.push(`${k} must be a new password of at least 16 characters.`);
if (e.DB_ADMIN_PASSWORD && e.DB_ADMIN_PASSWORD === e.DB_APP_PASSWORD) problems.push('The two database passwords must be different.');
if ((e.DATA_KEY ?? '').length < 32) problems.push('DATA_KEY must be random text of at least 32 characters.');
if (!(e.BASE_URL ?? '').startsWith('https://')) problems.push('BASE_URL must start with https://');
if (problems.length) { console.error(`Nothing was changed. Please fix .env:\n${problems.map(p => `  - ${p}`).join('\n')}`); process.exit(1); }

await setup(name);
const note = await adminTx(async q => {
  await q.query(`insert into plans(id, name, price_minor, max_tables) values ('starter','Starter',500000,15),('growth','Growth',1000000,40),('pro','Pro',2000000,150) on conflict do nothing`);
  if ((await q.query(`select 1 from users where role = 'platform'`)).rowCount) return 'The operator account already exists.';
  if (!e.OPERATOR_EMAIL || (e.OPERATOR_PASSWORD ?? '').length < 12) return 'No operator account yet. Set OPERATOR_EMAIL and OPERATOR_PASSWORD (at least 12 characters) and run this again.';
  await q.query(`insert into users(name, email, pw_hash, role) values ('Operator',$1,$2,'platform')`, [normalizeContact('email', e.OPERATOR_EMAIL).value, await hashSecret(e.OPERATOR_PASSWORD!)]);
  return 'Operator account created. Remove OPERATOR_PASSWORD from .env now.';
});
await closeDb();
console.log(`Database ${name} is ready.\n${note}`);
