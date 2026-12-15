import { AppError } from './errors';
// In memory, which is enough for one server. Move to PostgreSQL before running several.
const g = globalThis as unknown as { __tl_rl?: Map<string, number[]> };
const hits: Map<string, number[]> = (g.__tl_rl ??= new Map());
export function limit(key: string, max: number, seconds: number) {
  const now = Date.now();
  const recent = (hits.get(key) ?? []).filter(t => now - t < seconds * 1000);
  if (recent.length >= max) throw new AppError('TOO_MANY', 'Too many attempts. Please wait a moment and try again.', 429);
  recent.push(now); hits.set(key, recent);
  if (hits.size > 5000) for (const [k, v] of hits) if (now - v[v.length - 1] > 3600_000) hits.delete(k);
}
export const clearLimit = (key: string) => hits.delete(key);
