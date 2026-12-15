'use client';
import { formatMoney, type PaymentType } from '@/lib/money';
import type { daySummary } from '@/server/bills';

type Day = Awaited<ReturnType<typeof daySummary>>;
export const PAY: Record<PaymentType, string> = { cash: 'Cash', card: 'Card', wallet: 'Mobile wallet', bank: 'Bank transfer' };

export function DayTable({ d }: { d: Day }) {
  if (!d.byType.length) return <p className="text-muted">No payments recorded today.</p>;
  return (
    <div className="overflow-x-auto"><table className="num w-full min-w-md text-right"><thead className="text-sm text-muted"><tr><th className="py-2 text-left font-semibold">Payment</th><th className="text-left font-semibold">Cashier</th><th className="font-semibold">Bills</th><th className="font-semibold">Sales</th><th className="font-semibold">Tax</th><th className="font-semibold">Tips</th><th className="font-semibold">Collected</th></tr></thead>
      <tbody className="divide-y divide-line">{d.byType.map(r => <tr key={r.type + r.cashier}><td className="py-2 text-left">{PAY[r.type as PaymentType]}</td><td className="text-left">{r.cashier}</td><td>{r.bills}</td><td>{formatMoney(r.sales)}</td><td>{formatMoney(r.tax)}</td><td>{formatMoney(r.tips)}</td><td className="font-semibold">{formatMoney(r.collected)}</td></tr>)}</tbody></table>
      {d.refunds > 0 && <p className="num mt-2 text-right text-danger">Refunds: {formatMoney(d.refunds)}</p>}</div>
  );
}
