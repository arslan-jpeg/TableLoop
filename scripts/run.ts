// One command for the demo: database, data, web server. Usage: tsx scripts/run.ts [demo|dev|reset|e2e]
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
// @ts-ignore plain JavaScript helper
import { startPg } from './pg.mjs';
import { setup } from '../src/server/setup';

const mode = process.argv[2] ?? 'demo';
/** Another program may already use the port, on either kind of localhost. */
const taken = async (p: number) => (await Promise.all(['127.0.0.1', '::1'].map(h => new Promise<boolean>(res => {
  const c = net.connect(p, h); c.once('connect', () => { c.destroy(); res(true); }); c.once('error', () => res(false));
})))).some(Boolean);
let port = Number(process.env.PORT ?? (mode === 'e2e' ? 3197 : 3000));
if (mode !== 'e2e' && mode !== 'reset') while (await taken(port)) port++;
const db = mode === 'e2e' ? 'tableloop_test' : process.env.DB_NAME ?? 'tableloop_demo';

/** The address phones on the same Wi-Fi can open. */
function lanAddress() {
  const all = Object.entries(os.networkInterfaces()).flatMap(([name, list]) => (list ?? []).filter(a => a.family === 'IPv4' && !a.internal && !a.address.startsWith('169.254.')).map(a => ({ name, ip: a.address })));
  return (all.find(a => /wi-?fi|wlan/i.test(a.name)) ?? all.find(a => !/virtual|vethernet|vmware|docker|wsl/i.test(a.name)) ?? all[0])?.ip ?? 'localhost';
}

const stopPg = await startPg();
await setup(db, { reset: mode === 'reset' || mode === 'e2e', seed: db.endsWith('_demo') || db.endsWith('_test') });
if (mode === 'reset') { console.log('Demo data has been reset.'); await stopPg(); process.exit(0); }

const base = process.env.BASE_URL ?? (mode === 'e2e' ? `http://127.0.0.1:${port}` : `http://${lanAddress()}:${port}`);
const next = path.resolve('node_modules/next/dist/bin/next');
if (mode !== 'dev' && !fs.existsSync('.next/BUILD_ID')) { console.error('Run "npm run build" first.'); await stopPg(); process.exit(1); }
const child = spawn(process.execPath, [next, mode === 'dev' ? 'dev' : 'start', '-p', String(port), '-H', mode === 'e2e' ? '127.0.0.1' : '0.0.0.0'],
  { stdio: ['ignore', 'inherit', 'inherit'], env: { ...process.env, DB_NAME: db, BASE_URL: base, NEXT_TELEMETRY_DISABLED: '1' } });
// Reminders run beside the website, in this process.
Object.assign(process.env, { DB_NAME: db, BASE_URL: base });
const { startWorker } = await import('../src/server/worker');
const stopWorker = startWorker(mode === 'e2e' ? 3 : 10);
console.log(`\n  TableLoop is starting\n  On this computer:  http://localhost:${port}\n  On phones (same Wi-Fi):  ${base}\n  Stop with Ctrl+C\n`);

let stopping = false;
const stop = async (code = 0) => { if (stopping) return; stopping = true; child.kill(); await Promise.race([stopWorker(), new Promise(r => setTimeout(r, 3000))]); await stopPg(); process.exit(code); };
process.on('SIGINT', () => void stop()); process.on('SIGTERM', () => void stop());
child.on('exit', c => void stop(c ?? 0));
