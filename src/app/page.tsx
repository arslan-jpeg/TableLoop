const demo = () => (process.env.DB_NAME ?? 'tableloop_demo').endsWith('_demo');
export const dynamic = 'force-dynamic';

const STEPS = [
  ['The guest scans the table', 'The menu opens in their browser, in English or Urdu. There is no app to install.'],
  ['The kitchen hears the order', 'A new ticket rings until someone accepts it. Allergy notes stand out in red.'],
  ['The guest follows along', 'Their phone shows when the food is accepted, cooking and ready.'],
  ['The table pays its way', 'One bill, equal shares, or each guest pays for their own. Tax follows the payment type.'],
];

export default function Home() {
  return (
    <main>
      <div className="bg-olive text-cream">
        <header className="mx-auto flex max-w-6xl items-center justify-between p-5"><span className="font-display text-2xl">TableLoop</span><a href="/login" className="btn border border-cream/40 hover:bg-white/10">Restaurant sign-in</a></header>
        <div className="mx-auto grid max-w-6xl items-center gap-12 px-5 pb-20 pt-10 md:grid-cols-[1.2fr_1fr] md:pt-16">
          <div>
            <h1 className="text-5xl leading-[1.08] sm:text-6xl">Orders from the table, beside the POS you already use.</h1>
            <p className="mt-6 max-w-xl text-lg opacity-90">Guests scan, order and split the bill from their own phones. Your till stays where it is and keeps printing your tax invoices.</p>
            {demo() && <div className="mt-8 flex flex-wrap gap-3"><a href="/demo" className="btn-accent min-h-13 px-7 text-lg">Try it as a guest</a></div>}
          </div>
          <div aria-hidden className="mx-auto w-full max-w-xs rotate-2 rounded-[2rem] bg-cream p-4 text-ink shadow-2xl">
            <p className="font-display text-xl">Olive Table</p><p className="text-sm text-muted">Table 12</p>
            {[['🍗', 'Grilled Lemon Chicken', '1,150'], ['🍚', 'Chicken Biryani', '650'], ['🍮', 'Shahi Kheer', '320']].map(([e, n, p]) => <div key={n} className="mt-3 flex items-center gap-3 border-t border-line pt-3"><span className="grid size-13 place-items-center rounded-xl bg-citrus-soft text-2xl">{e}</span><span className="text-sm font-semibold">{n}<br /><span className="num font-normal">Rs {p}</span></span></div>)}
            <div className="mt-4 flex justify-between rounded-full bg-olive px-5 py-3 font-semibold text-cream"><span>Your order · 3</span><span className="num">Rs 2,120</span></div>
          </div>
        </div>
      </div>
      <section className="mx-auto max-w-6xl px-5 py-16"><h2 className="max-w-lg text-4xl">From the scan to the paid bill</h2>
        <ol className="mt-10 grid gap-x-12 gap-y-8 sm:grid-cols-2">{STEPS.map(([a, b], i) => <li key={a} className="flex gap-5"><span className="num font-display text-5xl leading-none text-citrus">{i + 1}</span><div><h3 className="text-lg font-bold">{a}</h3><p className="mt-1 text-muted">{b}</p></div></li>)}</ol></section>
    </main>
  );
}
