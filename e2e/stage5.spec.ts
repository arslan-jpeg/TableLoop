import { expect, test, type Browser, type Page } from '@playwright/test';

const shot = (p: Page, name: string, fullPage = false) => p.screenshot({ path: `docs/screenshots/${name}.png`, fullPage });
const errors: string[] = [];
async function open(browser: Browser, width: number, height: number) {
  const p = await (await browser.newContext({ viewport: { width, height }, baseURL: 'http://127.0.0.1:3197' })).newPage();
  p.on('pageerror', e => errors.push(e.message));
  p.on('dialog', d => void d.accept());
  return p;
}
async function signIn(p: Page, email: string, password = 'demo1234') {
  await p.goto('/login');
  await p.getByLabel('Email').fill(email);
  await p.getByLabel('Password').fill(password);
  await p.getByRole('button', { name: 'Sign in', exact: true }).click();
  await p.waitForURL(u => !u.pathname.startsWith('/login'));
}
const noSideScroll = async (p: Page) => expect(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
/** Calls the app as this person. Used for the steps that older tests already check on screen. */
async function call(p: Page, path: string, data?: object, method = data ? 'POST' : 'GET') {
  const r = await p.request.fetch(`/api/${path}`, { method, data, headers: { 'content-type': 'application/json' } });
  expect(r.ok(), `${path}: ${await r.text()}`).toBe(true);
  return r.json();
}
async function enter(p: Page, link: string) { await p.goto(link); await p.getByRole('button', { name: 'View menu' }).click(); await p.waitForURL('**/table'); }
async function signUp(p: Page, boss: Page, firstName: string, number: string) {
  const { id } = await call(p, 'verify/start', { kind: 'phone', value: number });
  const code = (await call(boss, 'admin/loyalty')).practice.inbox[0].body.slice(0, 6);
  await call(p, 'verify/confirm', { id, code, firstName, whatsapp: true });
}
async function eat(p: Page, boss: Page, dishes: string[]) {
  const menu = await call(p, 'menu'), ds = dishes.map(n => menu.dishes.find((d: { name: string }) => d.name === n));
  const o = await call(p, 'orders', { key: `e2e-${Math.random()}`.padEnd(12, '0'), expectedSubtotal: ds.reduce((a, d) => a + d.price, 0), lines: ds.map(d => ({ dishId: d.id, optionIds: [], qty: 1 })) });
  for (const status of ['accepted', 'preparing', 'ready', 'served']) await call(boss, `staff/orders/${o.id}/status`, { status }, 'PATCH');
}
const seating = async (boss: Page, label: string) => (await call(boss, 'staff/floor')).tables.find((t: { label: string }) => t.label === label).seatingId as string;
async function pay(boss: Page, label: string, who: string) {
  const id = await seating(boss, label), b = await call(boss, `staff/seatings/${id}/split`, { mode: 'single' }), c = b.checks.find((x: { status: string }) => x.status === 'open');
  await call(boss, `staff/checks/${c.id}/settle`, { paymentType: 'cash', expectedTotal: c.options.cash.total, guestId: b.guests.find((g: { name: string }) => g.name === who).id });
  await call(boss, `staff/seatings/${id}/close`, { reason: '' });
}

test('a guest brings a friend, staff confirm both, and each gets money off', async ({ browser }) => {
  const boss = await open(browser, 1280, 900), nadia = await open(browser, 390, 844), omar = await open(browser, 390, 844);
  await signIn(boss, 'owner@olive.test');
  const a = await call(boss, 'admin'), link = `/t/${a.tables.find((t: { label: string }) => t.label === '8').token}`;
  await enter(nadia, link); await signUp(nadia, boss, 'Nadia', '0301 5550001'); await call(nadia, 'claims', {});
  await eat(nadia, boss, ['Beef Nihari']); await pay(boss, '8', 'Nadia');
  await call(boss, 'admin/demo-clock', { days: 3 });
  await enter(nadia, link);
  await call(nadia, 'benefits', { rewardId: (await call(nadia, 'wallet')).reward.id });
  await eat(nadia, boss, ['Garden Chaat', 'Beef Nihari']); await pay(boss, '8', 'Nadia');
  await call(boss, 'admin/demo-clock', { days: 1 });

  await enter(nadia, link);
  await nadia.getByRole('tab', { name: 'Rewards' }).click();
  await expect(nadia.getByRole('heading', { name: 'Bring a friend' })).toBeVisible();
  await nadia.getByRole('heading', { name: 'Bring a friend' }).scrollIntoViewIfNeeded();
  await nadia.getByRole('button', { name: 'Copy link' }).click();
  await expect(nadia.getByText('Link copied.', { exact: false })).toBeVisible();
  await noSideScroll(nadia); await shot(nadia, '50-invite-a-friend');
  const code = (await call(nadia, 'wallet')).invite.code as string;

  await omar.goto(`/invite/${code}`);
  await expect(omar.getByText('Nadia invited you to')).toBeVisible();
  await shot(omar, '51-friend-opens-link');
  await omar.getByRole('button', { name: 'اردو' }).click();
  await expect(omar.getByText('دعوت کا کوڈ')).toBeVisible();
  await noSideScroll(omar); await shot(omar, '52-friend-opens-link-urdu');
  await omar.getByRole('button', { name: 'English' }).click();
  await enter(omar, link); await signUp(omar, boss, 'Omar', '0301 5550002'); await omar.reload();
  await omar.getByRole('tab', { name: 'Rewards' }).click();
  await expect(omar.getByLabel('Invitation code')).toHaveValue(code);
  await omar.getByRole('button', { name: 'Accept invitation' }).click();
  await expect(omar.getByText('Nadia invited you. Ask staff to confirm', { exact: false })).toBeVisible();

  await boss.goto('/staff');
  await boss.getByRole('button', { name: /^8/ }).click();
  await expect(boss.getByText('Nadia brought Omar', { exact: false })).toBeVisible();
  await shot(boss, '53-staff-confirm');
  await boss.getByRole('button', { name: 'Both are here' }).click();
  await expect(boss.getByText('Friend offer added to the bill.')).toBeVisible();
  await expect(omar.getByText('Staff confirmed your offer.', { exact: false })).toBeVisible();
  await eat(nadia, boss, ['Beef Nihari']); await eat(omar, boss, ['Daal Makhni']);
  await expect(boss.getByText('off Beef Nihari', { exact: false })).toBeVisible();
  await expect(boss.getByText('off Daal Makhni', { exact: false })).toBeVisible();
  await shot(boss, '54-bill-with-friend-offer');
  await omar.getByRole('tab', { name: /Orders & bill/ }).click();
  await expect(omar.getByText('Friend offer').first()).toBeVisible();
  await pay(boss, '8', 'Nadia');
  await expect.poll(async () => (await call(nadia, 'wallet')).invite.status).toBe('converted');
  await call(boss, 'admin/demo-clock', { days: null });
  expect(errors).toEqual([]);
});

test('the owner reads reports, imports a menu and translates it', async ({ browser }) => {
  const p = await open(browser, 1280, 900), phone = await open(browser, 390, 844);
  await signIn(p, 'owner@olive.test');
  await p.getByRole('button', { name: 'Demo tools' }).click();
  await p.getByRole('button', { name: 'Add a sample month' }).click();
  await expect(p.getByText('Sample month added.', { exact: false })).toBeVisible();
  await p.getByRole('button', { name: 'Reports' }).click();
  await expect(p.getByText('Sales each day (Rs)')).toBeVisible();
  const chart = p.getByRole('group', { name: /Sales each day/ });
  await chart.focus(); for (let i = 0; i < 4; i++) await p.keyboard.press('ArrowRight');
  await expect(chart.getByRole('status')).toContainText('bill');
  await shot(p, '55-reports'); await shot(p, '56-reports-full', true);
  const file = p.waitForEvent('download');
  await p.getByRole('button', { name: 'Download bills (CSV)' }).click();
  expect((await file).suggestedFilename()).toMatch(/^bills-.*\.csv$/);
  await p.getByRole('button', { name: '90 days' }).click();
  await expect(p.getByText('Sales each week (Rs)')).toBeVisible();

  await p.getByRole('button', { name: 'Menu', exact: true }).click();
  const upload = (text: string) => p.getByLabel('Upload menu').setInputFiles({ name: 'menu.csv', mimeType: 'text/csv', buffer: Buffer.from(`﻿${text}`) });
  await upload('category,name,price,contains\nDesserts & drinks,Gulab Jamun,280,"dairy, gluten"\nMains,Haleem,abc,');
  await expect(p.getByText('1 row needs fixing.', { exact: false })).toBeVisible();
  await expect(p.getByText('“abc” is not a price.')).toBeVisible();
  await shot(p, '57-menu-import-error');
  await p.getByRole('button', { name: 'Close' }).click();
  await upload('category,name,price,contains\nDesserts & drinks,Gulab Jamun,280,"dairy, gluten"\nMains,Haleem,590,gluten');
  await p.getByRole('button', { name: 'Save to my menu' }).click();
  await expect(p.getByText('Haleem', { exact: true })).toBeVisible();

  await p.getByRole('button', { name: 'Languages' }).click();
  await expect(p.getByRole('heading', { name: 'All texts' })).toBeVisible();
  await expect(p.getByText('Haleem')).toBeVisible();
  await shot(p, '58-languages');
  await p.getByLabel('Translation of Haleem').fill('حلیم');
  await p.getByRole('listitem').filter({ hasText: 'Haleem' }).getByRole('button', { name: 'Save' }).click();
  await expect(p.getByText('Translation saved.')).toBeVisible();
  // A new language: drafts stay hidden until someone says they were read.
  await p.getByLabel('Language').selectOption('skr');
  await expect(p.getByText('Guests cannot choose', { exact: false })).toBeVisible();
  const csv = (await call(p, 'admin/translations?lang=skr')).csv.replace('screen,menu,Menu,,', 'screen,menu,Menu,مینیو,');
  await p.getByLabel('Upload file').setInputFiles({ name: 'skr.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) });
  await expect(p.getByText('1 text will change.', { exact: false })).toBeVisible();
  await p.getByRole('button', { name: 'Save as drafts' }).click();
  await expect(p.getByText('Saved as drafts.')).toBeVisible();
  await p.getByRole('button', { name: 'Drafts 1' }).click();
  await p.getByRole('button', { name: 'Approve', exact: true }).click();
  await expect(p.getByText('There are no drafts.')).toBeVisible();

  await signIn(phone, 'owner@olive.test');
  await phone.getByRole('button', { name: 'Reports' }).click();
  await expect(phone.getByText('Sales each day (Rs)')).toBeVisible();
  await noSideScroll(phone); await shot(phone, '59-reports-phone', true);
  expect(errors).toEqual([]);
});

test('the operator sets prices, adds a restaurant, looks inside it and suspends it', async ({ browser }) => {
  const op = await open(browser, 1280, 900), owner = await open(browser, 1280, 900);
  await signIn(op, 'platform@tableloop.test');
  await op.getByRole('button', { name: 'Add a restaurant' }).click();
  await op.getByLabel('Restaurant name').fill('New Karahi House');
  await op.getByLabel('Owner name').fill('Zara'); await op.getByLabel('Owner email').fill('zara@newkarahi.test'); await op.getByLabel('First password').fill('first-pass-1');
  await op.getByRole('button', { name: 'Create restaurant' }).click();
  await expect(op.getByText('New Karahi House is ready.', { exact: false })).toBeVisible();
  await op.getByLabel('A restaurant pays you, a month').fill('5000');
  await op.getByLabel('Hosting and database, whole platform, a month').fill('6000');
  await expect(op.getByText('Missing prices:', { exact: false })).toBeVisible();
  await op.getByRole('button', { name: 'Save costs' }).click();
  await expect(op.getByText('Costs saved.')).toBeVisible();
  await shot(op, '60-platform', true);

  await signIn(owner, 'zara@newkarahi.test', 'first-pass-1');
  await expect(owner.getByText('Get ready for your first order')).toBeVisible();
  await expect(owner.getByText('Free trial until', { exact: false })).toBeVisible();
  await shot(owner, '61-setup-guide');
  await owner.getByRole('button', { name: 'Reports' }).click();
  await expect(owner.getByText('No bills were paid between', { exact: false })).toBeVisible();

  const row = op.getByRole('row', { name: /New Karahi House/ });
  await row.getByRole('button', { name: 'Support' }).click();
  await op.getByLabel('Why do you need to look?').fill('Owner asked for help with tax');
  await op.getByRole('button', { name: 'Open their admin' }).click();
  await expect(op.getByText('Support view until', { exact: false })).toBeVisible();
  await shot(op, '62-support-view');
  await op.getByRole('button', { name: 'Stop looking' }).click();
  await op.waitForURL('**/platform');
  await owner.reload(); await owner.getByRole('button', { name: 'History' }).click();
  await expect(owner.getByText('Owner asked for help with tax', { exact: false })).toBeVisible();

  await row.getByRole('button', { name: 'Suspend' }).click();
  await op.getByRole('dialog').getByRole('button', { name: 'Suspend' }).click();
  await expect(op.getByText('New Karahi House is suspended.')).toBeVisible();
  await owner.reload();
  await expect(owner.getByText('Phone ordering and offers stop after', { exact: false })).toBeVisible();
  await row.getByRole('button', { name: 'Record payment' }).click();
  await op.getByLabel('Amount (Rs)').fill('5000');
  await op.getByRole('dialog').getByRole('button', { name: 'Record payment' }).click();
  await expect(op.getByText('Payment recorded.')).toBeVisible();
  await expect(row.getByText('active')).toBeVisible();
  await row.getByRole('button', { name: 'Usage', exact: true }).click();
  await expect(op.getByText('for 1 month', { exact: false })).toBeVisible();
  expect(errors).toEqual([]);
});

test('without a connection the phone shows a clear page and keeps nothing private', async ({ browser }) => {
  const p = await open(browser, 390, 844);
  await p.goto('/login');
  await p.evaluate(async () => { await navigator.serviceWorker.ready; });
  await p.reload();
  await p.context().setOffline(true);
  await p.goto('/table');
  await expect(p.getByRole('heading', { name: 'No connection' })).toBeVisible();
  const kept = await p.evaluate(async () => (await Promise.all((await caches.keys()).map(async k => (await (await caches.open(k)).keys()).map(r => new URL(r.url).pathname)))).flat());
  expect(kept.filter(x => !x.startsWith('/_next/static/')).sort()).toEqual(['/icon-192.png', '/offline.html']);
  await shot(p, '63-offline');
});
