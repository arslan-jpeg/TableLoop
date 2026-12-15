import { expect, test, type Browser, type Page } from '@playwright/test';

const shot = (p: Page, name: string) => p.screenshot({ path: `docs/screenshots/${name}.png` });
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

test('a guest claims a free starter, returns next week, uses it and spends points', async ({ browser }) => {
  const admin = await open(browser, 1280, 850), kitchen = await open(browser, 1280, 850), till = await open(browser, 1280, 900), mary = await open(browser, 390, 844);
  await signIn(admin, 'owner@olive.test'); await signIn(kitchen, 'kitchen@olive.test'); await signIn(till, 'cashier@olive.test');
  await admin.getByRole('button', { name: 'Tables & QR' }).click();
  const link = (await admin.getByRole('listitem').filter({ hasText: 'Table 5' }).getByRole('link').getAttribute('href'))!;

  const enter = async () => { await mary.goto(link); await mary.getByRole('button', { name: 'View menu' }).click(); await mary.waitForURL('**/table'); await expect(mary.getByRole('heading', { name: 'Starters' })).toBeVisible(); };
  const add = async (dish: string) => {
    await mary.getByRole('tab', { name: 'Menu', exact: true }).click();
    await mary.getByPlaceholder('Search dishes').fill(dish);
    await mary.getByRole('listitem').filter({ hasText: dish }).getByRole('button').click();
    await mary.getByRole('button', { name: /Add to order/ }).click();
  };
  const order = async () => {
    await mary.getByRole('button', { name: /Your order/ }).click();
    await mary.getByRole('button', { name: /Place order/ }).click();
    await expect(mary.getByText('Waiting for staff')).toBeVisible();
    for (const step of ['Accept', 'Start cooking', 'Ready', 'Served']) await kitchen.getByRole('article').filter({ hasText: /Table\s*5/ }).getByRole('button', { name: step, exact: true }).click();
    await expect(mary.getByText('Waiting for staff')).toHaveCount(0);
  };
  const pay = async (amount: string, picture = '') => {
    await till.goto('/staff');
    await till.getByRole('button', { name: /^5/ }).click();
    await till.getByRole('button', { name: 'One bill', exact: true }).click();
    if (picture) { await expect(till.getByRole('button', { name: /^5/ })).toContainText('Rs 990'); await shot(till, picture); }
    await till.getByRole('button', { name: 'Take payment' }).click();
    await expect(till.getByLabel('Who earns the points?')).toContainText('Mary');
    await till.getByRole('button', { name: `Record ${amount} paid` }).click();
    await expect(till.getByText('Payment recorded.')).toBeVisible();
    await till.getByRole('button', { name: 'Close table' }).click();
    await expect(mary.getByText('This table is closed.', { exact: false })).toBeVisible();
  };

  // Visit 1: claim. Declining offers still gives the reward.
  await enter();
  await expect(mary.getByRole('heading', { name: 'A free starter on your next visit' })).toBeVisible();
  await noSideScroll(mary); await shot(mary, '20-offer');
  await mary.getByRole('button', { name: 'Claim offer' }).click();
  await mary.getByLabel('First name').fill('Mary');
  await mary.getByLabel('WhatsApp number').fill('0300 1234567');
  await expect(mary.getByRole('checkbox')).not.toBeChecked();
  await shot(mary, '21-join');
  await mary.getByRole('button', { name: 'Send my code' }).click();
  await admin.getByRole('button', { name: 'Demo tools' }).click();
  const text = await admin.getByText(/^\d{6} is your Olive Table code/).first().textContent();
  await shot(admin, '22-practice-inbox');
  await mary.getByLabel(/Enter the 6-digit code/).fill('000000' === text!.slice(0, 6) ? '111111' : '000000');
  await mary.getByRole('button', { name: 'Confirm' }).click();
  await expect(mary.getByText('That code is not right.', { exact: false })).toBeVisible();
  await mary.getByLabel(/Enter the 6-digit code/).fill(text!.slice(0, 6));
  await mary.getByRole('button', { name: 'Confirm' }).click();
  await expect(mary.getByText('Hello, Mary')).toBeVisible();
  await expect(mary.getByText('Ready for your next visit', { exact: false })).toBeVisible();
  await add('Beef Nihari'); await order();
  await pay('Rs 1,148.40');
  await mary.getByRole('radio', { name: '2 / 5' }).click();
  await mary.getByLabel('Private note to the restaurant').fill('A bit slow today');
  await shot(mary, '23-feedback');
  await mary.getByRole('button', { name: 'Send private feedback' }).click();
  await expect(mary.getByText('Thank you. The restaurant will read this.')).toBeVisible();

  // A week later her phone is recognised and the starter is free.
  await admin.getByRole('button', { name: 'Next week' }).click();
  await expect(admin.getByText('Moved forward one week.')).toBeVisible();
  await enter();
  await mary.getByRole('tab', { name: 'Rewards' }).click();
  await expect(mary.getByText('Hello, Mary')).toBeVisible();
  await noSideScroll(mary); await shot(mary, '24-wallet');
  await mary.getByRole('button', { name: 'Use now' }).first().click();
  await expect(mary.getByText('Your free starter is ready.', { exact: false })).toBeVisible();
  await add('Garden Chaat'); await add('Beef Nihari'); await order();
  await expect(mary.getByText('Your free starter', { exact: true })).toBeVisible();
  await shot(mary, '25-bill-with-reward');
  await pay('Rs 1,148.40', '26-staff-reward');
  await mary.getByRole('tab', { name: 'Rewards' }).click();
  await expect(mary.getByText('You have used this reward.', { exact: false })).toBeVisible();
  await expect(mary.getByText('25', { exact: true })).toBeVisible();

  // Next day: 15 points for a lassi, then the owner changes the price.
  await admin.getByRole('button', { name: 'Next day' }).click();
  await expect(admin.getByText('Moved forward one day.')).toBeVisible();
  await enter();
  await mary.getByRole('tab', { name: 'Rewards' }).click();
  await mary.getByRole('listitem').filter({ hasText: 'Sweet Lassi' }).getByRole('button', { name: 'Use now' }).click();
  await expect(mary.getByText('Now order this dish', { exact: false })).toBeVisible();
  await admin.getByRole('button', { name: 'Rewards', exact: true }).click();
  await admin.getByLabel('Points for Sweet Lassi').fill('40');
  await admin.getByRole('listitem').filter({ hasText: 'Sweet Lassi' }).getByRole('button', { name: 'Save' }).click();
  await expect(admin.getByText('Sweet Lassi saved.')).toBeVisible();
  await shot(admin, '27-admin-rewards');
  await add('Sweet Lassi'); await add('Beef Nihari'); await order();
  await pay('Rs 1,148.40');
  await mary.getByRole('tab', { name: 'Rewards' }).click();
  await expect(mary.getByText('20', { exact: true })).toBeVisible(); // 25 − 15 + 10

  // Urdu wallet and the saved page.
  await mary.getByLabel('Language').selectOption('ur');
  await expect(mary.getByText('خوش آمدید، Mary')).toBeVisible();
  await noSideScroll(mary); await shot(mary, '28-wallet-urdu');
  await mary.getByRole('link', { name: 'میرے انعامات کا صفحہ' }).click();
  await mary.waitForURL('**/wallet/**');
  await expect(mary.getByText('خوش آمدید، Mary')).toBeVisible();
  const stranger = await open(browser, 390, 844);
  await stranger.goto(mary.url());
  await expect(stranger.getByText('Please verify your number', { exact: false })).toBeVisible();

  await admin.getByRole('button', { name: 'Guests' }).click();
  await expect(admin.getByRole('row', { name: /Mary.*3.*20/ })).toBeVisible();
  await shot(admin, '29-admin-guests');
  await admin.getByRole('button', { name: 'Feedback' }).click();
  await expect(admin.getByText('Needs attention')).toBeVisible();
  await admin.getByRole('button', { name: 'Demo tools' }).click();
  await admin.getByRole('button', { name: 'Back to today' }).click();
  await expect(admin.getByText('Back to the real date.')).toBeVisible();
  expect(errors).toEqual([]);
});
