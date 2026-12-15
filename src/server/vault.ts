// Contact details and reward codes are encrypted. Lookups use a keyed digest, so a stolen database reveals neither.
import { createCipheriv, createDecipheriv, createHmac, hkdfSync, randomBytes, randomInt } from 'node:crypto';
import { AppError } from './errors';

export const isPractice = () => /_(demo|test)$/.test(process.env.DB_NAME ?? 'tableloop_demo');
function key(purpose: string) {
  const secret = process.env.DATA_KEY ?? (isPractice() ? 'practice-data-only' : '');
  if (!secret) throw new Error('DATA_KEY is required outside demo databases.');
  return Buffer.from(hkdfSync('sha256', secret, 'tableloop', purpose, 32));
}
export function seal(text: string) {
  const iv = randomBytes(12), c = createCipheriv('aes-256-gcm', key('encrypt'), iv);
  const body = Buffer.concat([c.update(text, 'utf8'), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), body]).toString('base64');
}
export function unseal(text: string) {
  const b = Buffer.from(text, 'base64'), d = createDecipheriv('aes-256-gcm', key('encrypt'), b.subarray(0, 12));
  d.setAuthTag(b.subarray(12, 28));
  return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8');
}
export const digest = (purpose: string, text: string) => createHmac('sha256', key(`lookup:${purpose}`)).update(text).digest('hex');

const ALPHABET = 'ACDEFGHJKMNPQRTUVWXY34679'; // no look-alike characters
export const newRewardCode = () => Array.from({ length: 10 }, () => ALPHABET[randomInt(ALPHABET.length)]).join('');
export const cleanCode = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, '');
export const newOtp = () => String(randomInt(1_000_000)).padStart(6, '0');

/** Accepts 0300 1234567, +92 300 1234567 and full international numbers. */
export function normalizeContact(kind: 'phone' | 'email', raw: string): { value: string; masked: string } {
  if (kind === 'email') {
    const v = raw.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v) || v.length > 200) throw new AppError('INVALID', 'Please check the email address.');
    const [a, b] = v.split('@');
    return { value: v, masked: `${a[0]}•••@${b}` };
  }
  let v = raw.replace(/[\s().-]/g, '');
  if (v.startsWith('00')) v = `+${v.slice(2)}`;
  else if (/^03\d{9}$/.test(v)) v = `+92${v.slice(1)}`;
  else if (/^923\d{9}$/.test(v)) v = `+${v}`;
  if (!/^\+[1-9]\d{8,14}$/.test(v) || (v.startsWith('+92') && !/^\+923\d{9}$/.test(v))) throw new AppError('INVALID', 'Please check the mobile number, for example 0300 1234567.');
  return { value: v, masked: `${v.slice(0, 4)}•••${v.slice(-3)}` };
}
