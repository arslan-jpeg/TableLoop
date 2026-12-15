import { expect, test, type Page } from '@playwright/test';

const shot = (p: Page, name: string) => p.screenshot({ path: `docs/screenshots/${name}.png` });
async function signIn(p: Page, email: string) {
  await p.goto('/login');
  await p.getByLabel('Email').fill(email);
  await p.getByLabel('Password').fill('demo1234');
  await p.getByRole('button', { name: 'Sign in', exact: true }).click();
  await p.waitForURL(u => !u.pathname.startsWith('/login'));
}

test('guests ask hard questions, Urdu allergy wording needs approval, and AI stays off', async ({ browser }) => {
  const page = async (width: number, height: number) => (await browser.newContext({ viewport: { width, height }, baseURL: 'http://127.0.0.1:3197' })).newPage();
  const admin = await page(1280, 900), guest = await page(390, 844), boss = await page(1280, 800);
  await signIn(admin, 'owner@olive.test');
  await admin.getByRole('button', { name: 'Tables & QR' }).click();
  await guest.goto((await admin.getByRole('listitem').filter({ hasText: 'Table 8' }).getByRole('link').getAttribute('href'))!);
  await guest.getByRole('button', { name: 'View menu' }).click();
  await guest.getByRole('tab', { name: 'Ask the menu' }).click();
  const box = guest.locator('form input');
  const ask = async (q: string, reply: string) => { await box.fill(q); await guest.keyboard.press('Enter'); await expect(guest.getByText(reply, { exact: false }).last()).toBeVisible(); };

  await ask('I do not eat meat, kuch batao', 'Here is what we have');
  await ask('lemon chicken with soy glaze, is it gluten free?', 'The “Soy glaze” choice contains gluten');
  await ask('is it halal?', 'The menu does not say');
  await expect(guest.getByRole('button', { name: 'Ask staff' }).last()).toBeVisible();
  await expect(guest.getByText('An AI service may help', { exact: false })).toHaveCount(0);
  expect(await guest.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await shot(guest, '30-ask-hard');

  // Urdu allergy answers stay in English until the owner confirms a check.
  await guest.getByLabel('Language').selectOption('ur');
  await ask('کیا چکن تکہ میں دودھ ہے؟', 'Chicken Tikka contains dairy');
  await admin.getByRole('button', { name: 'Settings' }).click();
  await admin.getByText('Read the اردو allergy wording').click();
  await expect(admin.getByText('Chicken Tikka contains dairy.')).toBeVisible();
  await shot(admin, '31-allergy-wording');
  await admin.getByLabel(/A fluent person has checked/).check();
  await admin.getByRole('button', { name: 'Save settings' }).click();
  await expect(admin.getByText('Settings saved.')).toBeVisible();
  await ask('کیا چکن تکہ میں دودھ ہے؟', 'چکن تکہ میں دودھ شامل ہے');
  await shot(guest, '32-ask-urdu');

  await signIn(boss, 'platform@tableloop.test');
  await expect(boss.getByText('AI help is not connected.', { exact: false })).toBeVisible();
  const limit = boss.getByLabel('Monthly AI limit for Olive Table in US dollars');
  await limit.fill('0.5'); await boss.getByRole('row', { name: /Olive Table/ }).getByRole('button', { name: 'Save', exact: true }).click();
  await expect(boss.getByText('at least $1', { exact: false })).toBeVisible();
  await limit.fill('5'); await boss.getByRole('row', { name: /Olive Table/ }).getByRole('button', { name: 'Save', exact: true }).click();
  await expect(boss.getByText('can use up to $5.00', { exact: false })).toBeVisible();
  await shot(boss, '33-platform-ai');
});
