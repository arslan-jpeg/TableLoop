'use client';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api, ApiError, newKey, useLive } from '@/lib/client';
import { formatMoney, totals } from '@/lib/money';
import { LANGUAGES, setOwnTexts, translate, type Key } from '@/lib/i18n';
import type { Dish, Menu } from '@/server/menu';
import type { getBill } from '@/server/bills';
import { Loading, Notice, Sheet } from '../ui';
import { Feedback, SignUp, WalletView, type Offer } from '../rewards';

type Bill = Awaited<ReturnType<typeof getBill>>;
type Order = { id: string; number: number; status: string; reason: string | null; guest: string | null; mine: boolean; lines: { id: string; name: string; qty: number; total: number; options: { name: string }[] }[] };
type Me = { me: string; seating: { status: string; table: string }; orders: Order[]; bill: Bill };
type Line = { id: string; dishId: string; optionIds: string[]; qty: number };
type Msg = { from: 'you' | 'menu'; text: string; dishIds?: string[]; askStaff?: boolean };
const FILTERS = ['popular', 'vegetarian', 'spicy', 'mild'] as const;
const STEPS = ['submitted', 'accepted', 'preparing', 'ready', 'served'];

export default function Table() {
  const { data: me, error, online, reload } = useLive<Me>('guest', 'guest');
  const [lang, setLangState] = useState('en');
  const [menu, setMenu] = useState<Menu | null>(null);
  const [tab, setTab] = useState<'menu' | 'ask' | 'orders' | 'rewards'>('menu');
  const [cart, setCart] = useState<Line[]>([]);
  const [open, setOpen] = useState<Dish | null>(null);
  const [showCart, setShowCart] = useState(false);
  const [msg, setMsg] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const [chat, setChat] = useState<Msg[]>([]);
  const t = (k: Key) => translate(lang, k);
  const [offer, setOffer] = useState<Offer | null>(null), [join, setJoin] = useState<null | 'reward' | 'points'>(null), [hideOffer, setHideOffer] = useState(true);
  const loadOffer = useCallback(() => api<Offer>('offer').then(setOffer, () => {}), []);
  useEffect(() => { void loadOffer(); setHideOffer(sessionStorage.getItem('tl_offer') === 'no'); if (location.hash === '#orders') setTab('orders'); }, [loadOffer]);

  const loadMenu = useCallback((l: string) => api<Menu>(`menu?lang=${l}`).then(m => { setOwnTexts(l, m.texts); setMenu(m); if (!m.location.languages.includes(l)) setLangState('en'); }, () => {}), []);
  useEffect(() => {
    const l = localStorage.getItem('tl_lang') ?? 'en';
    setLangState(l in LANGUAGES ? l : 'en');
    try { setCart(JSON.parse(sessionStorage.getItem('tl_cart') ?? '[]')); } catch { /* start empty */ }
  }, []);
  // Refresh the menu whenever the restaurant changes something.
  useEffect(() => { if (me) void loadMenu(lang); }, [me, lang, loadMenu]);
  const save = (c: Line[]) => { setCart(c); sessionStorage.setItem('tl_cart', JSON.stringify(c)); };
  const setLang = (l: string) => { setLangState(l); localStorage.setItem('tl_lang', l); };
  useEffect(() => { if (!msg) return; const x = setTimeout(() => setMsg(null), 5000); return () => clearTimeout(x); }, [msg]);
  const ask = async (kind: string, message: string, done: Key) => {
    try { await api('assistance', { kind, message }); setMsg({ kind: 'ok', text: t(done) }); } catch (e) { setMsg({ kind: 'error', text: (e as Error).message }); }
  };

  const priced = useMemo(() => cart.flatMap(l => {
    const d = menu?.dishes.find(x => x.id === l.dishId);
    if (!d) return [];
    const opts = d.groups.flatMap(g => g.options).filter(o => l.optionIds.includes(o.id));
    const unit = d.price + opts.reduce((s, o) => s + o.price, 0);
    return [{ ...l, dish: d, opts, total: unit * l.qty, ok: d.available && opts.every(o => o.available) }];
  }), [cart, menu]);
  const count = priced.reduce((s, l) => s + l.qty, 0), subtotal = priced.reduce((s, l) => s + l.total, 0);

  if (error && !me) return <main className="mx-auto grid max-w-md gap-4 p-8 text-center"><h1 className="text-3xl">{error.code === 'SCAN_AGAIN' ? 'Scan your table' : 'Something went wrong'}</h1><p>{error.message}</p><button className="btn-line" onClick={() => void reload()}>{t('retry')}</button></main>;
  if (!me || !menu) return <Loading />;
  const closed = me.seating.status === 'closed', money = (n: number) => <span className="num">{formatMoney(n, menu.location.currency)}</span>;
  const activeOrders = me.orders.filter(o => !['served', 'rejected', 'cancelled'].includes(o.status)).length;

  return (
    <div lang={lang} dir={LANGUAGES[lang].dir} className="mx-auto min-h-dvh max-w-2xl pb-36">
      <header className="sticky top-0 z-20 bg-cream/95 backdrop-blur">
        <div className="flex items-center gap-3 px-4 pt-3">
          <div className="min-w-0 flex-1"><p lang="en" dir="ltr" className="line-clamp-2 font-display text-lg !leading-tight in-[[dir=rtl]]:text-right">{menu.business.name}</p><p className="text-sm text-muted">{t('table')} <span className="num">{me.seating.table}</span></p></div>
          {menu.location.languages.length > 1 && <select aria-label="Language" className="field w-auto !min-h-11 !py-1" value={lang} onChange={e => setLang(e.target.value)}>{menu.location.languages.map(l => <option key={l} value={l}>{LANGUAGES[l]?.name ?? l}</option>)}</select>}
          <button className="btn-line !px-4" onClick={() => void ask('help', '', 'staffCalled')}>{t('callStaff')}</button>
        </div>
        <div role="tablist" className="mt-2 flex border-b border-line px-2">
          {(['menu', 'ask', 'orders', 'rewards'] as const).filter(x => x !== 'rewards' || offer?.signedIn || offer?.welcomeOn || offer?.pointsOn).map(x => (
            <button key={x} role="tab" aria-selected={tab === x} onClick={() => setTab(x)} className={`min-h-12 flex-auto border-b-3 px-1.5 text-sm font-semibold sm:text-base ${tab === x ? 'border-olive text-ink' : 'border-transparent text-muted'}`}>
              {t(x === 'orders' ? 'myOrder' : x)}{x === 'orders' && activeOrders > 0 && <span className="num chip ms-2 bg-citrus text-ink">{activeOrders}</span>}
            </button>
          ))}
        </div>
      </header>
      <div className="grid gap-3 px-4 pt-4 empty:hidden">
        {!online && <Notice kind="error">{t('offline')}</Notice>}
        {closed && <Notice>{t('closed')}</Notice>}
        {!closed && !menu.location.accepting && <Notice>{t('suspended')}</Notice>}
        {msg && <Notice kind={msg.kind}>{msg.text}</Notice>}
      </div>

      {tab === 'menu' && offer?.welcomeOn && !offer.signedIn && !hideOffer && !closed && (
        <section className="mx-4 mt-4 rounded-2xl bg-olive p-4 text-cream"><h2 className="text-xl">{t('offerTitle')}</h2><p className="text-sm opacity-90">{t('offerSub')}</p>
          <div className="mt-3 grid grid-cols-2 gap-2"><button className="btn-accent" onClick={() => setJoin('reward')}>{t('claim')}</button><button className="btn bg-cream text-ink" onClick={() => { setHideOffer(true); sessionStorage.setItem('tl_offer', 'no'); }}>{t('viewMenu')}</button></div></section>
      )}
      {tab === 'menu' && <MenuTab menu={menu} t={t} money={money} onOpen={setOpen} />}
      {tab === 'ask' && <AskTab menu={menu} lang={lang} t={t} money={money} onOpen={setOpen} chat={chat} setChat={setChat} askStaff={q => void ask('allergy', q, 'staffCalled')} />}
      {tab === 'orders' && <OrdersTab me={me} t={t} money={money} closed={closed} ask={ask} browse={() => setTab('menu')} lang={lang} />}

      {tab === 'rewards' && offer && (offer.signedIn ? <WalletView lang={lang} atTable={!closed} offer={offer} refreshKey={me} onChanged={() => void reload()} />
        : <div className="grid gap-4 px-4 pt-6"><h2 className="text-3xl">{t(offer.welcomeOn ? 'offerTitle' : 'openRewards')}</h2>{offer.pointsOn && <p className="text-muted">{t('joinPoints')}</p>}<button className="btn-accent min-h-13" onClick={() => setJoin(offer.welcomeOn && !closed ? 'reward' : 'points')}>{t(offer.welcomeOn && !closed ? 'claim' : 'join')}</button>{offer.welcomeOn && !closed && <button className="btn-line" onClick={() => setJoin('points')}>{t('join')}</button>}</div>)}
      {join && offer && <SignUp offer={offer} lang={lang} forReward={join === 'reward'} onClose={() => setJoin(null)} onDone={() => { setJoin(null); void loadOffer(); setTab('rewards'); void reload(); }} />}

      {count > 0 && !closed && (
        <div className="fixed inset-x-0 bottom-0 z-30 bg-gradient-to-t from-cream via-cream to-transparent px-4 pb-5 pt-8">
          <button className="btn-main mx-auto flex min-h-14 w-full max-w-2xl !justify-between text-lg" onClick={() => setShowCart(true)}><span>{t('cart')} · <span className="num">{count}</span></span>{money(subtotal)}</button>
        </div>
      )}
      {open && <DishSheet dish={open} t={t} money={money} canAdd={!closed && menu.location.accepting} onClose={() => setOpen(null)} onAdd={(optionIds, qty) => {
        const same = cart.find(l => l.dishId === open.id && l.optionIds.join() === optionIds.join());
        save(same ? cart.map(l => l === same ? { ...l, qty: Math.min(20, l.qty + qty) } : l) : [...cart, { id: newKey(), dishId: open.id, optionIds, qty }]);
        setOpen(null);
      }} />}
      {showCart && <CartSheet lines={priced} menu={menu} t={t} money={money} subtotal={subtotal} onClose={() => setShowCart(false)} onChange={save} cart={cart}
        onPlaced={() => { save([]); setShowCart(false); setTab('orders'); void reload(); }} refresh={() => loadMenu(lang)} />}
    </div>
  );
}

type T = (k: Key) => string;
/** Untranslated English inside an Urdu page keeps its own font and direction. */
const textLang = (s: string) => /[\u0600-\u06ff]/.test(s) ? { lang: 'ur', dir: 'rtl' as const } : { lang: 'en', dir: 'ltr' as const };
type Money = (n: number) => React.ReactNode;

function DishRow({ d, t, money, onOpen }: { d: Dish; t: T; money: Money; onOpen: (d: Dish) => void }) {
  return (
    <li>
      <button disabled={!d.available} onClick={() => onOpen(d)} className="flex w-full items-center gap-4 py-3.5 text-start">
        <span aria-hidden className={`grid size-18 shrink-0 place-items-center rounded-2xl text-4xl ${d.tags.includes('spicy') ? 'bg-citrus-soft' : 'bg-olive-soft'}`}>{d.emoji}</span>
        <span className="min-w-0 flex-1">
          <span className="block font-semibold">{d.name}</span>
          <span {...textLang(d.description)} className="line-clamp-2 block text-sm text-muted in-[[dir=rtl]]:text-right">{d.description}</span>
          <span className="mt-1 flex flex-wrap items-center gap-2 text-sm"><b>{money(d.price)}</b>{d.tags.includes('popular') && <span className="chip bg-citrus-soft">{t('popular')}</span>}{d.tags.includes('spicy') && <span aria-label={t('spicy')}>🌶️</span>}</span>
        </span>
        {d.available ? <span aria-hidden className="grid size-11 shrink-0 place-items-center rounded-full border border-line bg-paper text-2xl leading-none text-olive">+</span> : <span className="chip bg-line">{t('soldOut')}</span>}
      </button>
    </li>
  );
}

function MenuTab({ menu, t, money, onOpen }: { menu: Menu; t: T; money: Money; onOpen: (d: Dish) => void }) {
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<string | null>(null);
  const s = search.trim().toLowerCase();
  const shown = menu.dishes.filter(d => (!filter || d.tags.includes(filter)) && (!s || [...d.names, d.description].some(x => x.toLowerCase().includes(s))));
  return (
    <div className="px-4 pt-4">
      <input type="search" className="field" placeholder={t('search')} aria-label={t('search')} value={search} onChange={e => setSearch(e.target.value)} />
      <div className="mt-3 flex flex-wrap gap-2" role="group" aria-label={t('filters')}>
        {FILTERS.map(f => <button key={f} aria-pressed={filter === f} onClick={() => setFilter(filter === f ? null : f)} className={`min-h-11 rounded-full border px-4 text-sm font-semibold ${filter === f ? 'border-olive bg-olive text-cream' : 'border-line bg-paper'}`}>{t(f)}</button>)}
      </div>
      {!s && !filter && <nav className="-mx-4 mt-3 flex gap-5 overflow-x-auto px-4" aria-label={t('menu')}>{menu.categories.map(c => <a key={c.id} href={`#c-${c.id}`} className="flex min-h-11 shrink-0 items-center font-semibold text-olive underline decoration-citrus decoration-2 underline-offset-4">{c.name}</a>)}</nav>}
      {menu.categories.map(c => {
        const list = shown.filter(d => d.categoryId === c.id);
        return list.length > 0 && <section key={c.id} id={`c-${c.id}`} className="scroll-mt-32 pt-5"><h2 className="text-2xl">{c.name}</h2><ul className="divide-y divide-line">{list.map(d => <DishRow key={d.id} d={d} t={t} money={money} onOpen={onOpen} />)}</ul></section>;
      })}
      {!shown.length && <p className="py-12 text-center text-muted">{t('noMatch')}</p>}
    </div>
  );
}

function AskTab({ menu, lang, t, money, onOpen, chat, setChat, askStaff }: { menu: Menu; lang: string; t: T; money: Money; onOpen: (d: Dish) => void; chat: Msg[]; setChat: React.Dispatch<React.SetStateAction<Msg[]>>; askStaff: (q: string) => void }) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => { if (chat.length) end.current?.scrollIntoView({ block: 'end' }); }, [chat]);
  const send = async (question: string) => {
    if (!question.trim() || busy) return;
    const previous = [...chat].reverse().find(m => m.dishIds?.length)?.dishIds ?? [];
    setText(''); setBusy(true); setChat(c => [...c, { from: 'you', text: question }]);
    try { const a = await api<Omit<Msg, 'from'>>(`chat?lang=${lang}`, { question, previous: previous.slice(0, 6) }); setChat(c => [...c, { from: 'menu', ...a }]); }
    catch (e) { setChat(c => [...c, { from: 'menu', text: (e as Error).message }]); }
    setBusy(false);
  };
  return (
    <div className="px-4 pt-5">
      {!chat.length && <h2 className="mb-4 text-2xl">{t('askHello')}</h2>}
      <div aria-live="polite" className="grid gap-4">
        {chat.map((m, i) => m.from === 'you'
          ? <p key={i} dir="auto" className="ms-auto max-w-[85%] rounded-2xl rounded-ee-sm bg-olive px-4 py-2.5 text-cream">{m.text}</p>
          : <div key={i} className="grid gap-1">
              <p dir="auto" className="whitespace-pre-line">{m.text}</p>
              {!!m.dishIds?.length && <ul className="divide-y divide-line">{m.dishIds.flatMap(id => menu.dishes.filter(d => d.id === id)).map(d => <DishRow key={d.id} d={d} t={t} money={money} onOpen={onOpen} />)}</ul>}
              {m.askStaff && <button className="btn-line w-fit" onClick={() => askStaff(chat[i - 1]?.text ?? '')}>{t('askStaff')}</button>}
            </div>)}
      </div>
      <div className="mt-5 flex flex-wrap gap-2">{(['q1', 'q2', 'q3', 'q4'] as const).map(k => <button key={k} className="btn-line !px-4 text-sm" onClick={() => void send(t(k))}>{t(k)}</button>)}</div>
      <form className="mt-4 flex gap-2" onSubmit={e => { e.preventDefault(); void send(text); }}>
        <input className="field" dir="auto" maxLength={300} value={text} onChange={e => setText(e.target.value)} placeholder={t('askPlaceholder')} aria-label={t('ask')} />
        <button className="btn-accent shrink-0" disabled={busy || !text.trim()} aria-label={t('ask')}><span className="rtl:rotate-180">➜</span></button>
      </form>
      {menu.aiOn && <p className="mt-2 text-sm text-muted">{t('aiNote')}</p>}
      <div ref={end} className="h-4" />
    </div>
  );
}

function DishSheet({ dish: d, t, money, canAdd, onClose, onAdd }: { dish: Dish; t: T; money: Money; canAdd: boolean; onClose: () => void; onAdd: (o: string[], q: number) => void }) {
  const [picked, setPicked] = useState<string[]>([]);
  const [qty, setQty] = useState(1);
  const opts = d.groups.flatMap(g => g.options);
  const unit = d.price + opts.filter(o => picked.includes(o.id)).reduce((s, o) => s + o.price, 0);
  const valid = d.groups.every(g => g.options.filter(o => picked.includes(o.id)).length >= g.min);
  const contains = [...new Set([...d.allergens, ...opts.filter(o => picked.includes(o.id)).flatMap(o => o.allergens)])];
  return (
    <Sheet title={d.name} onClose={onClose}>
      <div className="grid gap-5">
        <p {...textLang(d.description)} className="text-muted">{d.description}</p>
        <div lang="en" dir="ltr" className="rounded-xl bg-cream px-4 py-3 text-sm">
          {d.approved ? <>{contains.length ? <p><b>Contains:</b> {contains.join(', ')}</p> : <p>The kitchen has not listed any allergens for this dish.</p>}{d.crossContact.length > 0 && <p><b>May contain traces of:</b> {d.crossContact.join(', ')}</p>}</> : <p><b>{translate('en', 'unverified')}</b></p>}
          <p className="mt-1 text-muted">{translate('en', 'allergyHint')}</p>
        </div>
        {d.groups.map(g => (
          <fieldset key={g.id}>
            <legend className="mb-2 font-semibold">{g.name} <span className="text-sm font-normal text-muted">{t(g.min ? 'required' : 'optional')}</span></legend>
            <div className="divide-y divide-line rounded-xl border border-line">
              {g.options.map(o => {
                const on = picked.includes(o.id), one = g.max === 1, mine = g.options.map(x => x.id);
                return (
                  <label key={o.id} className={`flex min-h-12 items-center gap-3 px-4 ${o.available ? 'cursor-pointer' : 'text-muted line-through'}`}>
                    <input type="checkbox" className="size-5 accent-olive" checked={on} disabled={!o.available || (!one && !on && picked.filter(p => mine.includes(p)).length >= g.max)}
                      onChange={() => setPicked(p => on ? p.filter(x => x !== o.id) : [...(one ? p.filter(x => !mine.includes(x)) : p), o.id])} />
                    <span className="flex-1">{o.name}</span>{o.price > 0 && <span className="text-sm">+ {money(o.price)}</span>}
                  </label>
                );
              })}
            </div>
          </fieldset>
        ))}
        <div className="flex items-center gap-3">
          <Stepper qty={qty} set={setQty} min={1} />
          <button className="btn-accent min-h-13 flex-1" disabled={!valid || !canAdd} onClick={() => onAdd(opts.filter(o => picked.includes(o.id)).map(o => o.id), qty)}>{t('addToOrder')} · {money(unit * qty)}</button>
        </div>
      </div>
    </Sheet>
  );
}

const Stepper = ({ qty, set, min }: { qty: number; set: (n: number) => void; min: number }) => (
  <div dir="ltr" className="flex shrink-0 items-center rounded-full border border-line">
    <button className="size-11 text-2xl" aria-label="Fewer" disabled={qty <= min} onClick={() => set(qty - 1)}>−</button>
    <span className="num w-7 text-center font-semibold" aria-live="polite">{qty}</span>
    <button className="size-11 text-2xl" aria-label="More" disabled={qty >= 20} onClick={() => set(qty + 1)}>+</button>
  </div>
);

function CartSheet({ lines, cart, menu, t, money, subtotal, onClose, onChange, onPlaced, refresh }: {
  lines: (Line & { dish: Dish; opts: { name: string }[]; total: number; ok: boolean })[]; cart: Line[]; menu: Menu; t: T; money: Money; subtotal: number;
  onClose: () => void; onChange: (c: Line[]) => void; onPlaced: () => void; refresh: () => Promise<void>;
}) {
  const [note, setNote] = useState(''), [allergy, setAllergy] = useState(''), [busy, setBusy] = useState(false), [err, setErr] = useState('');
  const key = useRef(newKey()); // one key per attempt, so a double tap sends one order
  const cash = totals(subtotal, menu.location.feeBp, menu.rates.cash), card = totals(subtotal, menu.location.feeBp, menu.rates.card);
  const edit = (c: Line[]) => { key.current = newKey(); onChange(c); };
  const place = async () => {
    setBusy(true); setErr('');
    try {
      await api('orders', { key: key.current, note, allergyNote: allergy, expectedSubtotal: subtotal, lines: lines.map(l => ({ dishId: l.dishId, optionIds: l.optionIds, qty: l.qty })) });
      onPlaced();
    } catch (e) { const x = e as ApiError; setErr(x.message); if (x.code !== 'OFFLINE') key.current = newKey(); await refresh(); setBusy(false); }
  };
  return (
    <Sheet title={t('cart')} onClose={onClose}>
      {!lines.length ? <p className="py-8 text-center text-muted">{t('emptyCart')}</p> : (
        <div className="grid gap-5">
          <ul className="divide-y divide-line">
            {lines.map(l => (
              <li key={l.id} className="flex items-center gap-3 py-3">
                <div className="min-w-0 flex-1"><p className="font-semibold">{l.dish.name}</p>{l.opts.length > 0 && <p className="text-sm text-muted">{l.opts.map(o => o.name).join(', ')}</p>}{!l.ok && <p className="text-sm font-semibold text-danger">{t('soldOut')}</p>}
                  <p className="text-sm">{money(l.total)} <button className="ms-2 min-h-8 text-danger underline" onClick={() => edit(cart.filter(x => x.id !== l.id))}>{t('remove')}</button></p></div>
                <Stepper qty={l.qty} min={1} set={q => edit(cart.map(x => x.id === l.id ? { ...x, qty: q } : x))} />
              </li>
            ))}
          </ul>
          <label><span className="label">{t('allergyNote')} <span className="font-normal text-muted">({t('optional')})</span></span><input className="field" maxLength={300} dir="auto" value={allergy} onChange={e => { setAllergy(e.target.value); key.current = newKey(); }} /><span className="mt-1 block text-sm text-muted">{t('allergyHint')}</span></label>
          <label><span className="label">{t('note')} <span className="font-normal text-muted">({t('optional')})</span></span><input className="field" maxLength={300} dir="auto" value={note} onChange={e => { setNote(e.target.value); key.current = newKey(); }} /></label>
          <div className="rounded-xl bg-cream p-4">
            <p className="flex justify-between"><span>{t('subtotal')}</span>{money(subtotal)}</p>
            {cash.fee > 0 && <p className="flex justify-between"><span>{t('fee')}</span>{money(cash.fee)}</p>}
            {cash.total === card.total ? <p className="mt-2 flex justify-between text-lg font-bold"><span>{t('total')}</span>{money(cash.total)}</p> : <>
              <p className="mt-2 flex justify-between font-bold"><span>{t('payCash')}</span>{money(cash.total)}</p>
              <p className="flex justify-between font-bold"><span>{t('payCard')}</span>{money(card.total)}</p>
              <p className="mt-1 text-sm text-muted">{t('taxNote')}</p></>}
          </div>
          {err && <Notice kind="error">{err}</Notice>}
          <button className="btn-accent min-h-14 text-lg" disabled={busy || lines.some(l => !l.ok)} onClick={() => void place()}>{t(busy ? 'placing' : 'place')}</button>
        </div>
      )}
    </Sheet>
  );
}

function OrdersTab({ me, t, money, closed, ask, browse, lang }: { lang: string; me: Me; t: T; money: Money; closed: boolean; ask: (k: string, m: string, d: Key) => Promise<void>; browse: () => void }) {
  const [people, setPeople] = useState(Math.max(2, new Set(me.orders.map(o => o.guest)).size));
  const b = me.bill;
  if (!me.orders.length) return <div className="grid justify-items-center gap-4 px-4 py-16"><p className="text-muted">{t('noOrders')}</p><button className="btn-main" onClick={browse}>{t('browse')}</button></div>;
  return (
    <div className="grid gap-6 px-4 pt-5">
      {b.checks.some(c => c.status === 'paid') && <Feedback lang={lang} />}
      <ul className="grid gap-3" aria-live="polite">
        {[...me.orders].reverse().map(o => {
          const step = STEPS.indexOf(o.status), bad = step < 0;
          return (
            <li key={o.id} className="card p-4">
              <div className="flex items-baseline justify-between gap-3"><p className="text-sm text-muted">{t('order')} <span className="num">#{o.number}</span>{o.mine && ` · ${t('you')}`}</p><p className={`font-semibold ${bad ? 'text-danger' : 'text-olive'}`}>{t(`s_${o.status}` as Key)}</p></div>
              {bad ? o.reason && <p className="mt-2 rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger" dir="auto">{o.reason}</p>
                : <div className="mt-3 flex gap-1" aria-hidden>{STEPS.map((s, i) => <span key={s} className={`h-1.5 flex-1 rounded-full ${i <= step ? 'bg-citrus' : 'bg-line'}`} />)}</div>}
              <ul className="mt-3 text-sm">{o.lines.map(l => <li key={l.id} className="flex justify-between gap-3"><span><span className="num">{l.qty} ×</span> {l.name}{l.options.length > 0 && <span className="text-muted"> ({l.options.map(x => x.name).join(', ')})</span>}</span>{money(l.total)}</li>)}</ul>
            </li>
          );
        })}
      </ul>
      {(b.subtotal > 0 || b.benefits.some(h => h.amount > 0)) && (
        <section className="card p-4">
          <h2 className="mb-2 text-2xl">{t('tableBill')}</h2>
          {b.benefits.filter(h => h.amount > 0).map(h => <p key={h.id} className="flex justify-between text-olive"><span>{h.label === 'Free starter' ? t('freeStarter') : h.label === 'Birthday dessert' ? t('birthdayGift') : h.label === 'Friend offer' ? t('friendOffer') : h.on}</span><span>−{money(h.amount)}</span></p>)}
          <p className="flex justify-between"><span>{t('subtotal')}</span>{money(b.subtotal)}</p>
          {b.checks.length <= 1 && <><p className="flex justify-between font-semibold"><span>{t('payCash')}</span>{money(b.options.cash.total)}</p><p className="flex justify-between font-semibold"><span>{t('payCard')}</span>{money(b.options.card.total)}</p></>}
          {b.checks.length > 0 && <ul className="mt-3 divide-y divide-line border-t border-line">{b.checks.map(c => <li key={c.id} className="flex items-center justify-between gap-3 py-2"><span>{c.label}</span>{c.paid ? <span className="chip bg-olive-soft text-olive">{t('paid')} · {money(c.paid.total)}</span> : <span className="text-end text-sm">{t('payCash')} {money(c.options.cash.total)}<br />{t('payCard')} {money(c.options.card.total)}</span>}</li>)}</ul>}
          {!closed && b.checks.every(c => c.status === 'open') && (
            <div className="mt-4 grid gap-3 border-t border-line pt-4">
              <button className="btn-main" onClick={() => void ask('bill', '', 'billSent')}>{t('requestBill')}</button>
              <p className="font-semibold">{t('splitBill')}</p>
              <div className="flex flex-wrap items-center gap-2"><Stepper qty={people} set={setPeople} min={2} /><span>{t('people')}</span><button className="btn-line ms-auto" onClick={() => void ask('split', `equal:${people}`, 'splitSent')}>{t('splitEqual')}</button></div>
              <button className="btn-line" onClick={() => void ask('split', 'guest', 'splitSent')}>{t('splitGuest')}</button>
            </div>
          )}
        </section>
      )}
    </div>
  );
}
