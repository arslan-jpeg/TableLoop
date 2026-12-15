'use client';
import { useCallback, useEffect, useRef, useState } from 'react';

export class ApiError extends Error { constructor(public code: string, message: string, public status: number, public details?: any) { super(message); } }

export async function api<T = any>(path: string, body?: unknown, method = body === undefined ? 'GET' : 'POST'): Promise<T> {
  let r: Response;
  try {
    r = await fetch(`/api/${path}`, { method, headers: method === 'GET' ? {} : { 'content-type': 'application/json' }, body: method === 'GET' ? undefined : JSON.stringify(body ?? {}), cache: 'no-store' });
  } catch { throw new ApiError('OFFLINE', 'No connection. Check the Wi-Fi and try again.', 0); }
  const j = await r.json().catch(() => null);
  if (!r.ok) throw new ApiError(j?.error?.code ?? 'ERROR', j?.error?.message ?? 'Something went wrong. Please try again.', r.status, j?.error?.details);
  return j as T;
}

/** Loads data and keeps it fresh: instant updates when connected, plus a check every few seconds as backup. */
export function useLive<T>(path: string, as: 'staff' | 'guest') {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [online, setOnline] = useState(true);
  const seq = useRef(0);
  const reload = useCallback(async () => {
    const n = ++seq.current;
    try { const d = await api<T>(path); if (n === seq.current) { setData(d); setError(null); setOnline(true); } }
    catch (e) { if (n === seq.current) { const x = e as ApiError; if (x.code === 'OFFLINE') setOnline(false); else setError(x); } }
  }, [path]);
  useEffect(() => {
    void reload();
    const es = new EventSource(`/api/live?as=${as}`);
    es.onmessage = () => void reload();
    const timer = setInterval(() => void reload(), 8000);
    return () => { es.close(); clearInterval(timer); };
  }, [reload, as]);
  return { data, error, online, reload };
}

/** crypto.randomUUID is unavailable on plain http, which the Wi-Fi demo uses. */
export const newKey = () => [...crypto.getRandomValues(new Uint8Array(16))].map(b => b.toString(16).padStart(2, '0')).join('');

/** Gives the browser a file to keep. */
export function saveFile(name: string, text: string, type = 'text/csv;charset=utf-8') {
  const url = URL.createObjectURL(new Blob([text], { type })), a = document.createElement('a');
  a.href = url; a.download = name; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export function useNow(ms = 15000) {
  const [now, set] = useState(() => Date.now());
  useEffect(() => { const t = setInterval(() => set(Date.now()), ms); return () => clearInterval(t); }, [ms]);
  return now;
}
export const minutes = (since: string, now: number) => Math.max(0, Math.floor((now - new Date(since).getTime()) / 60000));
