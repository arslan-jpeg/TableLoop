// Pure money rules, shared by server and browser. All amounts are integer minor units (paisa).
export const PAYMENT_TYPES = ['cash', 'card', 'wallet', 'bank'] as const;
export type PaymentType = (typeof PAYMENT_TYPES)[number];
export type Rates = Record<PaymentType, number>;

/** Half-up percentage, in basis points. 1600 = 16%. */
export const pct = (amount: number, bp: number) => Math.floor((amount * bp + 5000) / 10000);

/** Default rule: prices exclude tax, and the service fee is not taxed. */
export function totals(subtotal: number, feeBp: number, taxBp: number) {
  const fee = pct(subtotal, feeBp);
  const tax = pct(subtotal, taxBp);
  return { subtotal, fee, tax, total: subtotal + fee + tax };
}

/** Splits each line between n people. Leftover paisa rotate, so shares differ by at most one
 *  paisa and always add up to the original amounts. Returns result[person][line]. */
export function splitLines(lines: number[], n: number): number[][] {
  if (!Number.isInteger(n) || n < 1) throw new Error('n must be a positive integer');
  const out = Array.from({ length: n }, () => lines.map(() => 0));
  let turn = 0;
  lines.forEach((amount, l) => {
    const base = Math.floor(amount / n);
    let extra = amount - base * n;
    for (let p = 0; p < n; p++) out[p][l] = base;
    for (; extra > 0; extra--) { out[turn][l]++; turn = (turn + 1) % n; }
  });
  return out;
}

export function formatMoney(minor: number, currency = 'PKR') {
  const whole = minor % 100 === 0;
  const n = (minor / 100).toLocaleString('en-US', { minimumFractionDigits: whole ? 0 : 2, maximumFractionDigits: 2 });
  return currency === 'PKR' ? `Rs ${n}` : `${currency} ${n}`;
}
