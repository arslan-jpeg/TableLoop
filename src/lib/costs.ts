// The operator's monthly cost worksheet. A blank price is unknown, never zero.
export const VOLUMES = { verifications: ['Verification messages', 300], promotions: ['Offer messages', 400], emails: ['Emails', 0], aiQuestions: ['AI questions', 600] } as const;
export const PRICES = {
  hosting: ['Hosting and database, whole platform, a month', 'shared'], monitoring: ['Monitoring and backups, whole platform, a month', 'shared'],
  verification: ['One WhatsApp verification message', 'verifications'], promotion: ['One WhatsApp offer message', 'promotions'], email: ['One email', 'emails'], ai: ['One AI question', 'aiQuestions'],
} as const;
export type Costs = { prices: Partial<Record<keyof typeof PRICES | 'subscription' | 'setup', number>>; volumes: Partial<Record<keyof typeof VOLUMES, number>>; retry: number };
/** Amounts in rupees. `unknown` lists the prices still missing, so a margin is never shown as certain when it is not. */
export function monthly(c: Costs, restaurants: number) {
  const unknown: string[] = [];
  let cost = 0;
  for (const [k, [label, per]] of Object.entries(PRICES)) {
    const price = c.prices[k as keyof typeof PRICES], volume = per === 'shared' ? 1 : (c.volumes[per] ?? VOLUMES[per][1]) * restaurants * (1 + c.retry / 100);
    if (!volume) continue;
    if (price === undefined) unknown.push(label); else cost += price * volume;
  }
  const income = c.prices.subscription === undefined ? null : c.prices.subscription * restaurants;
  return { cost, income, margin: income === null ? null : income - cost, unknown };
}
