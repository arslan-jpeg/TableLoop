// Project-local PostgreSQL. No Docker and no system install needed.
import EmbeddedPostgres from 'embedded-postgres';
import fs from 'node:fs';
import path from 'node:path';
import net from 'node:net';
import { execFileSync } from 'node:child_process';
import pgClient from 'pg';

const root = path.resolve(import.meta.dirname, '..');
export const PG_PORT = Number(process.env.PG_PORT ?? 54329);
const dataDir = path.join(root, '.data', 'pg');

/** Windows PCs without the Visual C++ runtime cannot start PostgreSQL.
 *  Copy Microsoft's signed DLLs from Edge/OneDrive into this project only. */
function ensureRuntime() {
  if (process.platform !== 'win32') return;
  const bin = path.join(root, 'node_modules/@embedded-postgres/windows-x64/native/bin');
  const need = ['vcruntime140.dll', 'vcruntime140_1.dll', 'msvcp140.dll'];
  const sys = path.join(process.env.SystemRoot ?? 'C:/Windows', 'System32');
  const missing = need.filter(d => !fs.existsSync(path.join(sys, d)) && !fs.existsSync(path.join(bin, d)));
  if (!missing.length) return;
  const bases = [
    'C:/Program Files (x86)/Microsoft/EdgeCore',
    'C:/Program Files (x86)/Microsoft/Edge/Application',
    'C:/Program Files (x86)/Microsoft/EdgeWebView/Application',
    path.join(process.env.LOCALAPPDATA ?? '', 'Microsoft/OneDrive'),
  ];
  const dirs = bases.filter(b => fs.existsSync(b)).flatMap(b => fs.readdirSync(b).map(n => path.join(b, n)));
  const src = dirs.find(d => need.every(f => fs.existsSync(path.join(d, f))));
  if (!src) throw new Error('Install the "Microsoft Visual C++ 2015-2022 Redistributable (x64)" and try again.');
  for (const f of missing) fs.copyFileSync(path.join(src, f), path.join(bin, f));
}

const portOpen = () => new Promise(res => {
  const s = net.connect(PG_PORT, '127.0.0.1');
  s.once('connect', () => { s.destroy(); res(true); });
  s.once('error', () => res(false));
});

const answers = async () => {
  const c = new pgClient.Client({ host: '127.0.0.1', port: PG_PORT, user: 'postgres', password: 'local-dev-only', database: 'postgres', connectionTimeoutMillis: 4000 });
  try { await c.connect(); await c.query('select 1'); return true; } catch { return false; } finally { await c.end().catch(() => {}); }
};

/** If the window was closed suddenly, a leftover process can hold the port without answering.
 *  Only stops postgres.exe files that live inside this project folder. */
function clearLeftovers() {
  if (process.platform !== 'win32') throw new Error(`Port ${PG_PORT} is in use by something that is not our database.`);
  const exe = path.join(root, 'node_modules', '@embedded-postgres', 'windows-x64', 'native', 'bin', 'postgres.exe');
  execFileSync('powershell.exe', ['-NoProfile', '-Command',
    "Get-CimInstance Win32_Process -Filter \"Name='postgres.exe'\" | Where-Object { $_.CommandLine -and $_.CommandLine.Replace('/','\\').TrimStart('\"').StartsWith($env:TL_PG_EXE, 'OrdinalIgnoreCase') } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }"],
    { env: { ...process.env, TL_PG_EXE: exe }, stdio: 'ignore' });
}

/** Starts PostgreSQL, or reuses the one already running. Returns a stop function. */
export async function startPg() {
  if (await portOpen()) {
    if (await answers()) return async () => {};
    clearLeftovers();
    for (let i = 0; i < 20 && await portOpen(); i++) await new Promise(r => setTimeout(r, 250));
    if (await portOpen()) throw new Error(`Port ${PG_PORT} is in use by another program.`);
  }
  ensureRuntime();
  const pg = new EmbeddedPostgres({
    databaseDir: dataDir, user: 'postgres', password: 'local-dev-only', port: PG_PORT, persistent: true,
    initdbFlags: ['--encoding=UTF8', '--locale=C'],
    postgresFlags: ['-c', 'listen_addresses=127.0.0.1'],
    onLog: () => {}, onError: m => { if (/FATAL|PANIC/.test(String(m))) console.error(String(m)); },
  });
  if (!fs.existsSync(path.join(dataDir, 'PG_VERSION'))) await pg.initialise();
  await pg.start();
  return () => pg.stop();
}
