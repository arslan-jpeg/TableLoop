import { expect, test, type Browser, type Page } from '@playwright/test';

const shot = (p: Page, name: string) => p.screenshot({ path: `docs/screenshots/${name}.png` });
const errors: string[] = [];
async function open(browser: Browser, size: { width: number; height: number }) {
  const c = await browser.newContext({ viewport: size, baseURL: 'http://127.0.0.1:3197' });
  const p = await c.newPage();
  p.on('pageerror', e => errors.push(e.message));
  return p;
}
const phone = { width: 390, height: 844 }, small = { width: 360, height: 740 }, desk = { width: 1280, height: 850 };
async function signIn(p: Page, email: string) {
  await p.goto('/login');
  await p.getByLabel('Email').fill(email);
  await p.getByLabel('Password').fill('demo1234');
  await p.getByRole('button', { name: 'Sign in', exact: true }).click();
  await p.waitForURL(u => !u.pathname.startsWith('/login'));
}
const noSideScroll = async (p: Page) => expect(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);

test('a table orders, the kitchen cooks, and the bill is split and paid', async ({ browser }) => {
  const owner = await open(browser, desk);
  await owner.goto('/'); await shot(owner, '01-home');
  await signIn(owner, 'owner@olive.test');
  await owner.getByRole('button', { name: 'Tables & QR' }).click();
  const link = (await owner.getByRole('listitem').filter({ hasText: 'Table 12' }).getByRole('link').getAttribute('href'))!;

  const mary = await open(browser, phone), sam = await open(browser, small);
  await mary.goto(link); await shot(mary, '02-welcome');
  await mary.getByRole('button', { name: 'View menu' }).click();
  await expect(mary.getByRole('heading', { name: 'Starters' })).toBeVisible();
  await noSideScroll(mary); await shot(mary, '03-menu');

  // Ask the menu, then add a dish from the answer.
  await mary.getByRole('tab', { name: 'Ask the menu' }).click();
  await mary.getByPlaceholder('Do you have any chicken dishes?').fill('Is the lemon chicken gluten free?');
  await mary.keyboard.press('Enter');
  await expect(mary.getByText('lists the standard Grilled Lemon Chicken as free from gluten')).toBeVisible();
  await shot(mary, '04-ask');
  await mary.getByRole('button', { name: /^.*Grilled Lemon Chicken/ }).first().click();
  await mary.getByRole('button', { name: /Add to order/ }).click();
  await mary.getByRole('button', { name: /Your order/ }).click();
  await mary.getByLabel(/Allergy to tell/).fill('Sesame');
  await expect(mary.getByText('Rs 1,334')).toBeVisible(); // 1,150 + 16%
  await expect(mary.getByText('Rs 1,242')).toBeVisible(); // 1,150 + 8%
  await shot(mary, '05-cart');
  await mary.getByRole('button', { name: /Place order/ }).dblclick();
  await expect(mary.getByText('Waiting for staff')).toBeVisible();

  // Sam orders in Urdu on a small phone.
  await sam.goto(link);
  await sam.getByRole('button', { name: 'اردو' }).click();
  await sam.getByRole('button', { name: 'مینو دیکھیں' }).click();
  await sam.waitForURL('**/table');
  await expect(sam.getByRole('heading', { name: 'اسٹارٹر', exact: true })).toBeVisible();
  await noSideScroll(sam); await shot(sam, '06-menu-urdu');
  await sam.getByRole('button', { name: /چکن بریانی/ }).click();
  await expect(sam.getByRole('button', { name: /آرڈر میں شامل کریں/ })).toBeDisabled();
  await sam.getByText('سنگل').click();
  await sam.getByRole('button', { name: /آرڈر میں شامل کریں/ }).click();
  await sam.getByRole('button', { name: /آپ کا آرڈر/ }).click();
  await sam.getByRole('button', { name: /کاؤنٹر پر ادائیگی/ }).click();
  await expect(sam.getByText('عملے کا انتظار ہے').first()).toBeVisible();

  // Kitchen: exactly two tickets, even after the double tap.
  const kitchen = await open(browser, desk);
  await signIn(kitchen, 'kitchen@olive.test');
  await expect(kitchen).toHaveURL(/kitchen/);
  await expect(kitchen.getByRole('article')).toHaveCount(2);
  await expect(kitchen.getByText('ALLERGY: Sesame')).toBeVisible();
  await shot(kitchen, '07-kitchen');
  for (const step of ['Accept', 'Start cooking', 'Ready', 'Served']) {
    for (let left = 2; left > 0; left--) {
      const b = kitchen.getByRole('button', { name: step, exact: true });
      await expect(b).toHaveCount(left);
      await b.first().click();
    }
    await expect(kitchen.getByRole('button', { name: step, exact: true })).toHaveCount(0);
    if (step === 'Accept') await expect(mary.getByText('Accepted').first()).toBeVisible({ timeout: 4000 });
  }
  await expect(mary.getByText('Served').first()).toBeVisible();

  await mary.getByRole('button', { name: 'Each pays their own' }).click();
  await expect(mary.getByText('Staff will bring your split bills.')).toBeVisible();
  await shot(mary, '08-orders');

  // Cashier splits by guest and takes two payments.
  const till = await open(browser, desk);
  await signIn(till, 'cashier@olive.test');
  await expect(till.getByText('wants each guest to pay their own')).toBeVisible();
  await shot(till, '09-tables');
  await till.getByRole('button', { name: 'Open bill' }).click();
  await till.getByRole('button', { name: 'By guest' }).click();
  await expect(till.getByRole('button', { name: 'Take payment' })).toHaveCount(2);
  await shot(till, '10-split');
  await till.getByRole('button', { name: 'Take payment' }).first().click();
  await till.getByLabel('Cash given').fill('1500');
  await expect(till.getByText('Change: Rs 166')).toBeVisible();
  await till.getByLabel('POS invoice number').fill('A-101');
  await shot(till, '11-payment');
  await till.getByRole('button', { name: /Record Rs 1,334 paid/ }).click();
  await expect(till.getByRole('button', { name: 'Take payment' })).toHaveCount(1);
  await till.getByRole('button', { name: 'Take payment' }).click();
  await till.getByRole('button', { name: 'Card', exact: true }).click();
  await till.getByRole('button', { name: /Record Rs 702 paid/ }).click();
  await expect(till.getByText('Paid ✓')).toHaveCount(2);
  await till.getByRole('button', { name: 'Close table' }).click();
  await expect(mary.getByText('This table is closed.', { exact: false })).toBeVisible();

  await till.getByRole('button', { name: 'End of day' }).click();
  await expect(till.getByRole('cell', { name: 'Card', exact: true })).toBeVisible();
  await shot(till, '12-day');

  await owner.goto('/admin');
  await expect(owner.getByText('Rs 1,800').first()).toBeVisible();
  await owner.getByRole('button', { name: 'Menu', exact: true }).click(); await shot(owner, '13-admin-menu');
  await owner.getByRole('button', { name: 'Settings' }).click(); await shot(owner, '14-settings');
  await owner.goto('/admin/qr'); await expect(owner.getByText('Table 12')).toBeVisible(); await shot(owner, '15-qr');
  expect(errors).toEqual([]);
});

test('roles, PIN sign-in and suspension are enforced', async ({ browser }) => {
  const p = await open(browser, desk);
  expect((await p.request.get('/api/admin')).status()).toBe(401);
  await signIn(p, 'waiter@olive.test');
  expect((await p.request.get('/api/admin')).status()).toBe(403);
  expect((await p.request.get('/api/platform')).status()).toBe(403);
  expect((await p.request.post('/api/logout', { data: {}, headers: { origin: 'http://evil.test' } })).status()).toBe(403);

  const m = await open(browser, desk);
  await signIn(m, 'manager@olive.test');
  await m.goto('/admin');
  await m.getByRole('button', { name: 'Staff', exact: true }).click();
  await m.getByLabel('Tablet name').fill('Counter');
  await m.getByRole('button', { name: 'Register this device' }).click();
  await expect(m.getByText('This device is registered', { exact: false })).toBeVisible();
  await m.getByRole('button', { name: 'Switch user' }).click();
  await m.getByRole('button', { name: /Sana/ }).click();
  await m.getByLabel('PIN for Sana').fill('9999');
  await m.getByRole('button', { name: 'Sign in' }).click();
  await expect(m.getByText('That PIN is not right.')).toBeVisible();
  await m.getByLabel('PIN for Sana').fill('2222');
  await m.getByRole('button', { name: 'Sign in' }).click();
  await expect(m).toHaveURL(/staff/);

  const boss = await open(browser, desk);
  await signIn(boss, 'platform@tableloop.test');
  await expect(boss.getByText('Saffron Yard')).toBeVisible();
  await shot(boss, '16-platform');
  await boss.getByRole('button', { name: 'Add a restaurant' }).click();
  await boss.getByLabel('Restaurant name').fill('Test Dhaba');
  await boss.getByLabel('Owner name').fill('Test Owner');
  await boss.getByLabel('Owner email').fill('owner@dhaba.test');
  await boss.getByLabel('First password').fill('demo1234');
  await boss.getByRole('button', { name: 'Create restaurant' }).click();
  await expect(boss.getByText('Test Dhaba is ready', { exact: false })).toBeVisible();
  const fresh = await open(browser, desk);
  await signIn(fresh, 'owner@dhaba.test');
  await expect(fresh.getByRole('heading', { name: 'Test Dhaba' })).toBeVisible();
  await fresh.getByRole('button', { name: 'Tables & QR' }).click();
  const link = (await fresh.getByRole('link', { name: 'Open as guest' }).first().getAttribute('href'))!;
  boss.on('dialog', d => void d.accept());
  await boss.getByRole('row', { name: /Test Dhaba/ }).getByRole('button', { name: 'Suspend' }).click();
  await boss.getByLabel('When should it stop?').selectOption('0');
  await boss.getByRole('dialog').getByRole('button', { name: 'Suspend' }).click();
  await expect(boss.getByText('Test Dhaba is suspended.')).toBeVisible();
  const g = await open(browser, phone);
  await g.goto(link);
  await expect(g.getByText('Phone ordering is paused', { exact: false })).toBeVisible();
});
