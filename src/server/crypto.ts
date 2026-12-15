import { createHash, pbkdf2 as _pbkdf2, randomBytes, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

export const newToken = (bytes = 24) => randomBytes(bytes).toString('base64url');
export const sha = (s: string) => createHash('sha256').update(s).digest('hex');

// PBKDF2 needs almost no memory. The earlier choice, scrypt, needs 16 MB per check and
// failed twice ("Deriving bits failed") on the busy demo PC. The exact cause was not proven.
const derive = promisify(_pbkdf2), ITERATIONS = 210_000;
async function hash(secret: string, salt: Buffer, iterations: number, tries = 3): Promise<Buffer> {
  try { return await derive(secret, salt, iterations, 32, 'sha512'); } catch (e) {
    console.error('password check failed, tries left', tries - 1, (e as { code?: string }).code);
    if (tries <= 1) throw e;
    await new Promise(r => setTimeout(r, 300));
    return hash(secret, salt, iterations, tries - 1);
  }
}
export async function hashSecret(p: string) {
  const salt = randomBytes(16);
  return `pbkdf2:${ITERATIONS}:${salt.toString('hex')}:${(await hash(p, salt, ITERATIONS)).toString('hex')}`;
}
export async function checkSecret(p: string, stored: string | null) {
  // An unknown account does the same work, so timing does not reveal which emails exist.
  const [, n, s, h] = (stored ?? `pbkdf2:${ITERATIONS}:${'0'.repeat(32)}:${'0'.repeat(64)}`).split(':');
  const got = await hash(p, Buffer.from(s, 'hex'), Number(n));
  return timingSafeEqual(got, Buffer.from(h, 'hex')) && stored !== null;
}
