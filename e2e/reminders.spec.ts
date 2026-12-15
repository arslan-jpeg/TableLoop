import { expect, test, type Browser, type Page } from '@playwright/test';

const shot = (p: Page, name: string, fullPage = false) => p.screenshot({ path: `docs/screenshots/${name}.png`, fullPage });
const errors: string[] = [];
async function open(browser: Browser, width: number, height: number) {
  const p = await (await browser.newContext({ viewport: { width, height }, baseURL: 'http://127.0.0.1:3197' })).newPage();
  p.on('pageerror', e => errors.push(e.message));
  p.on('dialog', d => void d.accept());
  return p;
}
async function signIn(p: Page, email: string) {
  await p.goto('/login');
  await p.getByLabel('Email').fill(email);
  await p.getByLabel('Password').fill('demo1234');
  await p.getByRole('button', { name: 'Sign in', exact: true }).click();
  await p.waitForURL(u => !u.pathname.startsWith('/login'));
}
const noSideScroll = async (p: Page) => expect(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);

test('a reminder and a birthday gift arrive on time, and STOP works', async ({ browser }) => {
  test.setTimeout(120_000);
  const admin = await open(browser, 1280, 900), kitchen = await open(browser, 1280, 850), till = await open(browser, 1280, 900), zara = await open(browser, 390, 844);
  await signIn(admin, 'owner@olive.test'); await signIn(kitchen, 'kitchen@olive.test'); await signIn(till, 'cashier@olive.test');
  await admin.getByRole('button', { name: 'Tables & QR' }).click();
  const link = (await admin.getByRole('listitem').filter({ hasText: 'Table 8' }).getByRole('link').getAttribute('href'))!;
  const enter = async () => { await zara.goto(link); await zara.getByRole('button', { name: 'View menu' }).click(); await zara.waitForURL('**/table'); await expect(zara.getByRole('heading', { name: 'Starters' })).toBeVisible(); };
  const add = async (dish: string) => {
    await zara.getByRole('tab', { name: 'Menu', exact: true }).click();
    await zara.getByPlaceholder('Search dishes').fill(dish);
    await zara.getByRole('listitem').filter({ hasText: dish }).getByRole('button').click();
    await zara.getByRole('button', { name: /Add to order/ }).click();
  };
  const order = async () => {
    await zara.getByRole('button', { name: /Your order/ }).click();
    await zara.getByRole('button', { name: /Place order/ }).click();
    await expect(zara.getByText('Waiting for staff')).toBeVisible();
    for (const step of ['Accept', 'Start cooking', 'Ready', 'Served']) await kitchen.getByRole('article').filter({ hasText: /Table\s*8/ }).getByRole('button', { name: step, exact: true }).click();
    await expect(zara.getByText('Waiting for staff')).toHaveCount(0);
  };
  const pay = async () => {
    await till.goto('/staff');
    await till.getByRole('button', { name: /^8/ }).click();
    await till.getByRole('button', { name: 'One bill', exact: true }).click();
    await till.getByRole('button', { name: 'Take payment' }).click();
    await expect(till.getByLabel('Who earns the points?')).toContainText('Zara');
    await till.getByRole('button', { name: /^Record .* paid/ }).click();
    await expect(till.getByText('Payment recorded.')).toBeVisible();
    await till.getByRole('button', { name: 'Close table' }).click();
    await expect(zara.getByText('This table is closed.', { exact: false })).toBeVisible();
  };
  const move = async (name: 'Next week' | 'Next day') => {
    await admin.getByRole('button', { name: 'Demo tools' }).click();
    await Promise.all([admin.waitForResponse(r => r.url().endsWith('/admin/demo-clock') && r.ok()), admin.getByRole('button', { name }).click()]);
  };

  // Visit 1. Her birthday is 14 days away and she agrees to WhatsApp offers.
  await enter();
  await zara.getByRole('button', { name: 'Claim offer' }).click();
  await zara.getByLabel('First name').fill('Zara');
  await zara.getByLabel('WhatsApp number').fill('0301 7654321');
  const b = new Date(Date.now() + 14 * 86400_000), local = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Karachi' }).format(b).split('-').map(Number);
  await zara.getByLabel('Day', { exact: true }).selectOption(String(local[2])); await zara.getByLabel('Month', { exact: true }).selectOption(String(local[1]));
  await zara.getByRole('checkbox').check();
  await zara.getByRole('button', { name: 'Send my code' }).click();
  await admin.getByRole('button', { name: 'Demo tools' }).click();
  await expect(admin.getByText('0321', { exact: false }).or(admin.getByText(/^\d{6} is your Olive Table code/)).first()).toBeVisible();
  const card = admin.getByRole('listitem').filter({ hasText: '321' }).filter({ hasText: /is your Olive Table code/ }).first();
  await zara.getByLabel(/Enter the 6-digit code/).fill(/\d{6}(?= is your)/.exec((await card.textContent())!)![0]);
  await zara.getByRole('button', { name: 'Confirm' }).click();
  await expect(zara.getByText('Hello, Zara')).toBeVisible();
  await add('Beef Nihari'); await order(); await pay();

  // A week later the reminder is there. The extra day covers a test run in the evening.
  await admin.getByRole('button', { name: 'Messages', exact: true }).click();
  await expect(admin.getByText(/Free starter reminder for Zara/)).toBeVisible();
  await move('Next week'); await move('Next day');
  await expect(admin.getByText(/Zara, your free starter with a main course is waiting/)).toHaveCount(1);
  await shot(admin, '40-reminder-in-inbox');
  // The birthday message keeps two days' distance.
  await move('Next day'); await move('Next day');
  await expect(admin.getByText(/Zara, your birthday is coming up/)).toHaveCount(1);
  await expect(admin.getByText(/Zara, your free starter with a main course is waiting/)).toHaveCount(1);

  // Visit 2. The birthday dessert comes off the bill.
  await enter();
  await zara.getByRole('tab', { name: 'Rewards' }).click();
  const gift = zara.locator('section').filter({ has: zara.getByRole('heading', { name: 'Your birthday dessert' }) }).last();
  await expect(gift).toBeVisible();
  await noSideScroll(zara); await shot(zara, '41-birthday-gift', true);
  await gift.getByRole('button', { name: 'Use now' }).click();
  await expect(zara.getByText('Your birthday dessert is ready.', { exact: false })).toBeVisible();
  await add('Shahi Kheer'); await add('Beef Nihari'); await order();
  await expect(zara.getByText('Your birthday dessert', { exact: true })).toBeVisible();
  await shot(zara, '42-bill-with-birthday');
  await zara.getByLabel('Language').selectOption('ur');
  await zara.getByRole('tab').last().click();
  await expect(zara.getByRole('heading', { name: 'آپ کی سالگرہ کا میٹھا' })).toBeVisible();
  await noSideScroll(zara); await shot(zara, '43-birthday-urdu', true);
  await zara.getByLabel('Language').selectOption('en');
  await pay();

  // She answers STOP. Nothing more is planned for her on WhatsApp.
  await admin.getByRole('listitem').filter({ hasText: 'Zara, your birthday' }).getByRole('button', { name: 'Reply STOP as the guest' }).click();
  await expect(admin.getByText('The guest replied STOP.', { exact: false })).toBeVisible();
  await admin.getByRole('button', { name: 'Messages', exact: true }).click();
  await expect(admin.getByText(/The guest asked to stop|only if the guest agrees/).first()).toBeVisible({ timeout: 15_000 });
  await zara.getByRole('tab', { name: 'Rewards' }).click();
  await zara.reload(); await zara.getByRole('tab', { name: 'Rewards' }).click();
  await expect(zara.getByRole('checkbox', { name: /WhatsApp/ })).not.toBeChecked();

  // Wording: changing it removes approval, and the deadline cannot be removed.
  await shot(admin, '44-messages', true);
  const first = admin.locator('textarea').first();
  const before = await first.inputValue();
  await first.fill('Hello {{name}}, come back soon!');
  await admin.getByRole('button', { name: 'Save wording' }).click();
  await expect(admin.getByText('Please keep {{expiry}}', { exact: false })).toBeVisible();
  await first.fill(`${before} See you soon!`);
  await admin.getByRole('button', { name: 'Save wording' }).click();
  await expect(admin.getByText('Wording saved. Approve it before it is used.')).toBeVisible();
  await admin.getByRole('button', { name: 'I have checked it, approve' }).first().click();
  await expect(admin.getByText('Wording approved.')).toBeVisible();
  await admin.getByLabel('Most per guest each week').fill('3');
  await admin.getByRole('button', { name: 'Save message settings' }).click();
  await expect(admin.getByText('Message settings saved.')).toBeVisible();
  await admin.setViewportSize({ width: 390, height: 844 });
  await noSideScroll(admin); await shot(admin, '45-messages-phone', true);

  // The stop page refuses a made-up link, and the worker reports that it is alive.
  await zara.goto('/stop/not-a-real-link');
  await zara.getByRole('button', { name: /Stop offers/ }).click();
  await expect(zara.getByText('This link is not valid.', { exact: false })).toBeVisible();
  await shot(zara, '46-stop-page');
  expect((await zara.request.get('/api/health/worker')).status()).toBe(200);
  await admin.setViewportSize({ width: 1280, height: 900 });
  await admin.getByRole('button', { name: 'Demo tools' }).click();
  await admin.getByRole('button', { name: 'Back to today' }).click();
  await expect(admin.getByText('Back to the real date.')).toBeVisible();
  expect(errors).toEqual([]);
});
