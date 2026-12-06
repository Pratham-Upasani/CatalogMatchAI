import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, type Page, test } from '@playwright/test';
import { twoSheetWorkbook } from './workbook';

function loginFor(role: 'admin' | 'seller') {
  return JSON.parse(readFileSync(join(process.env.CATALOG_E2E_FIXTURES ?? '', 'demo-accounts.json'), 'utf8'))[
    role
  ] as { email: string; password: string };
}
async function login(page: Page, role: 'admin' | 'seller') {
  await page.goto('/login');
  const { email, password } = loginFor(role);
  await page.getByLabel('Email address').fill(email);
  await page.getByLabel('Password').fill(password);
  const submit = page.getByRole('button', { name: 'Log in', exact: true });
  const signIn = () =>
    Promise.all([
      page.waitForResponse((response) => new URL(response.url()).pathname === '/api/auth/sign-in/email'),
      submit.click(),
    ]).then(([response]) => response);
  let response = await signIn();
  // Each browser test shares the loopback network rate limit.
  if (response.status() === 429) {
    const seconds = Number(await response.headerValue('x-retry-after'));
    const delay = Number.isFinite(seconds) && seconds > 0 ? seconds : 10;
    await new Promise((resolve) => setTimeout(resolve, (Math.min(delay, 10) + 1) * 1000));
    response = await signIn();
  }
  expect(response.ok()).toBe(true);
  await expect(page).toHaveURL(new RegExp(`/${role}$`));
}

test('anonymous search, multi-turn local assistant, buyer confirmation and seller acceptance', async ({
  page,
  browser,
}) => {
  await page.goto('/');
  const home = page.getByRole('main');
  await expect(home.getByRole('heading', { name: 'Browse your supplier’s catalogue' })).toBeVisible();
  await expect(home.getByText(/without an account/)).toBeVisible();
  await expect(
    home.getByRole('region', { name: 'For suppliers' }).getByRole('link', { name: 'Create a storefront' }),
  ).toBeVisible();
  await page.getByRole('link', { name: 'Login', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Login', exact: true })).toBeVisible();
  await expect(page.getByRole('main').locator('.page-title p')).toHaveCount(0);
  await page.goto('/store/sharma-electronics');
  const input = page.getByRole('textbox', { name: 'Search catalogue' });
  await input.fill('laptop + mouse under ₹1,000');
  await page.getByRole('button', { name: 'Search', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'The matching bundle is above your budget' })).toBeVisible();
  await page.getByRole('button', { name: 'Shopping assistant' }).click();
  await page.getByRole('button', { name: 'Plan a school computer lab' }).click();
  await page.getByRole('button', { name: 'Send message' }).click();
  await expect(page.getByText('₹46,750', { exact: true })).toBeVisible();
  await page.getByRole('textbox', { name: 'Message assistant' }).fill('Budget is ₹40,000');
  await page.getByRole('button', { name: 'Send message' }).click();
  await expect(page.getByRole('heading', { name: 'The matching bundle is above your budget' })).toBeVisible();
  await page.getByRole('button', { name: 'Review purchase list' }).click();
  const review = page.getByRole('region', { name: 'Enquiry review' });
  await expect(review.getByRole('heading', { name: 'Review your enquiry' })).toBeVisible();
  await review.getByLabel('Email address').fill(`buyer-${randomUUID().slice(0, 8)}@school.test`);
  await review.getByRole('button', { name: 'Send verification code' }).click();
  await expect(review.getByRole('status')).toContainText('Check the local test inbox');
  await review.getByRole('button', { name: 'Read code from local test inbox' }).click();
  await expect(review.getByLabel('Verification code')).toHaveValue(/^\d{6}$/);
  await review.getByRole('button', { name: 'Verify email' }).click();
  await review.getByLabel('Full name').fill('Riya Patel');
  await review.getByLabel('Phone number').fill('9999999999');
  await review.getByRole('button', { name: 'Send enquiry', exact: true }).click();
  await expect(review.getByRole('heading', { name: 'Review your enquiry' })).toBeVisible();
  await review.getByRole('checkbox').check();
  await review.getByRole('button', { name: 'Send enquiry', exact: true }).click();
  await review.getByRole('link', { name: 'Track your enquiry' }).click();
  await expect(page.getByText('pending', { exact: true })).toBeVisible();
  const seller = await browser.newPage();
  await login(seller, 'seller');
  await seller.getByRole('link', { name: /^Enquiries/ }).click();
  const enquiry = seller.getByRole('article').filter({ has: seller.getByRole('heading', { name: 'Riya Patel' }) });
  await expect(enquiry.getByText(/@school\.test/)).toBeVisible();
  await expect(enquiry.getByText(/9999999999/)).toBeVisible();
  await expect(enquiry.getByRole('link')).toHaveCount(0);
  await seller.getByRole('button', { name: 'Accept enquiry' }).click();
  await expect(seller.getByText('accepted', { exact: true })).toBeVisible();
  await page.reload();
  await expect(page.getByText('accepted', { exact: true })).toBeVisible();
  await expect(page.getByText('Contact supplier at')).toBeVisible();
  await page.goto('/');
  await expect(page.getByRole('link', { name: 'Login', exact: true })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Finish setup' })).toHaveCount(0);
  await page.goto('/seller/onboard');
  await expect(page).toHaveURL(/\/login$/);
  await expect(page.getByRole('heading', { name: 'Login', exact: true })).toBeVisible();
  await seller.close();
});

test('enquiry review tells buyers which inbox contains the verification code', async ({ page }) => {
  await page.route('**/api/integrations', (route) =>
    route.fulfill({ json: { email: 'api', google: false, ai: 'simulated' } }),
  );
  await page.route('**/api/auth/email-otp/send-verification-otp', (route) =>
    route.fulfill({ json: { success: true } }),
  );
  await page.goto('/store/sharma-electronics');
  await page
    .getByRole('region', { name: 'Browse catalogue' })
    .getByRole('button', {
      name: 'Add Wired optical mouse to list',
    })
    .click();
  await page.getByRole('button', { name: 'Review selected products' }).click();
  const review = page.getByRole('region', { name: 'Enquiry review' });
  const destination = review.getByRole('status').filter({ hasText: 'Check your email inbox' });
  const email = review.getByLabel('Email address');
  await email.fill('buyer@example.test');
  await expect(destination).toHaveCount(0);
  await review.getByRole('button', { name: 'Send verification code' }).click();
  await expect(destination).toBeVisible();
  await expect(destination).toContainText('buyer@example.test');
  await expect(destination).toContainText('spam folder');
  await expect(review.getByLabel('Verification code')).toBeVisible();
  await email.fill('another@example.test');
  await expect(destination).toHaveCount(0);
});

test('new seller has an empty storefront and must confirm an upload mapping before publish', async ({ page }) => {
  const name = `Orchid Supply ${randomUUID().slice(0, 8)}`;
  await page.goto('/register');
  await page.getByLabel('Owner’s full name').fill('Local Test Owner');
  await page.getByLabel('Business name').fill(name);
  await page.getByLabel('Business category').fill('Supplies');
  await page.getByLabel('Phone number').fill('9999999999');
  await page.getByLabel('Email address').fill(`${randomUUID()}@supplier.test`);
  await page.getByLabel('Password').fill(randomUUID());
  await page.getByRole('button', { name: 'Create business account' }).click();
  await expect(page).toHaveURL(/\/seller$/);
  await expect(page.getByText('0 / 50', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Import Excel or CSV' }).click();
  const csv = readFileSync('public/samples/wholesale-catalogue.csv', 'utf8').replace(
    'Item Code,Item Name,Wholesale Price,Available Stock',
    'Item Code,Name,Cost,Ready to dispatch',
  );
  await page.getByLabel('Select Excel or CSV').setInputFiles({
    name: 'wholesale-catalogue.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(csv),
  });
  await expect(page.getByRole('heading', { name: 'Confirm column mappings' })).toBeVisible();
  await expect(page.getByRole('combobox', { name: 'Product name', exact: true })).toHaveValue('1');
  await expect(page.getByRole('combobox', { name: 'Unit price (INR)', exact: true })).toHaveValue('2');
  const stock = page.getByRole('combobox', { name: 'Stock', exact: true });
  await expect(stock).toHaveValue('');
  await stock.selectOption({ label: 'Ready to dispatch' });
  await expect(page.getByRole('button', { name: 'Publish catalogue' })).toBeDisabled();
  await page.getByRole('checkbox', { name: /I reviewed the mappings/ }).check();
  await page.getByRole('button', { name: 'Publish catalogue' }).click();
  await expect(page.getByText('3 products published.')).toBeVisible();
  await expect(page.getByText('3 / 50', { exact: true })).toBeVisible();
  await page.getByRole('link', { name: 'CatalogMatchAI home' }).first().click();
  await expect(page.getByRole('heading', { name: 'Manage your storefront' })).toBeVisible();
  await expect(page.getByRole('main').getByRole('definition')).toHaveText(['Local Test Owner', name, '1']);
  await expect(page.getByRole('link', { name: 'Create a storefront' })).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole('main').getByRole('definition')).toHaveText(['Local Test Owner', name, '1']);
  await page.getByRole('main').getByRole('link', { name: 'Manage storefront' }).click();
  await expect(page).toHaveURL(/\/seller$/);
  await page.getByRole('link', { name: /\/store\/orchid/ }).click();
  await expect(page.getByRole('heading', { name: 'Laptop stand' })).toBeVisible();
  await page.goto('/seller');
  await page.getByRole('button', { name: 'Import Excel or CSV' }).click();
  await page.getByLabel('Select Excel or CSV').setInputFiles({
    name: 'multi-sheet.xlsx',
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: twoSheetWorkbook(),
  });
  await page.getByLabel('Worksheet').selectOption({ label: 'Published sheet' });
  await page.getByLabel('Import destination').selectOption({ label: 'Replace wholesale-catalogue' });
  await page.getByRole('checkbox', { name: /I reviewed the mappings/ }).check();
  await page.getByRole('button', { name: 'Publish catalogue' }).click();
  await expect(page.getByText('1 product published.')).toBeVisible();
  await page.getByRole('link', { name: /\/store\/orchid/ }).click();
  await expect(page.getByRole('heading', { name: 'Excel Test Pack' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Laptop stand' })).toHaveCount(0);
  await page.goto('/seller');
  await page.getByRole('button', { name: 'Import Excel or CSV' }).click();
  const extraRows = Array.from({ length: 50 }, (_, index) => `Test Product ${index + 1},100,10`);
  await page.getByLabel('Select Excel or CSV').setInputFiles({
    name: 'plan-limit.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(['Name,Price,Stock', ...extraRows].join('\n')),
  });
  await page.getByRole('checkbox', { name: /I reviewed the mappings/ }).check();
  await page.getByRole('button', { name: 'Publish catalogue' }).click();
  const alert = page.getByRole('alert').filter({ hasText: 'combined product limit' });
  await expect(alert).toBeVisible();
  await expect(alert).toHaveCSS('border-top-style', 'solid');
});

test('administrator can assign an entitlement on localhost', async ({ page }) => {
  await page.goto('/admin');
  const signIn = new URL('/login', page.url()).href;
  await expect(page).toHaveURL(signIn);
  await expect(page.getByRole('link', { name: 'Admin login' })).toHaveCount(0);
  await login(page, 'admin');
  const plan = page.getByLabel('Plan for Sharma Electronics');
  await expect(plan).toBeVisible();
  await plan.selectOption('starter');
  await expect(plan).toHaveValue('starter');
  await expect(page.getByText('10 / 250', { exact: true })).toBeVisible();
  await expect(page.getByText(/payment collection is disabled/)).toBeVisible();
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page).toHaveURL(signIn);
  await page.goto('/admin/login');
  await expect(page.getByRole('heading', { name: 'Page not found' })).toBeVisible();

  await login(page, 'seller');
  await page.goto('/admin');
  await expect(page.getByRole('alert')).toHaveText('This account does not have admin access.');
});

for (const role of ['seller', 'admin'] as const) {
  test(`${role} stays signed in across full reloads and public navigation`, async ({ page }) => {
    await login(page, role);
    await page.reload();
    await expect(page.getByRole('button', { name: 'Sign out' })).toBeVisible();
    await page.getByRole('link', { name: 'CatalogMatchAI home' }).first().click();
    const dashboard = page
      .getByRole('navigation', { name: 'Main navigation' })
      .getByRole('link', { name: 'Dashboard' });
    await expect(dashboard).toHaveAttribute('href', `/${role}`);
    await page.reload();
    await expect(dashboard).toHaveAttribute('href', `/${role}`);
    await page.goto('/contact');
    await expect(dashboard).toHaveAttribute('href', `/${role}`);
    await page.goto('/login');
    await expect(page).toHaveURL(new RegExp(`/${role}$`));
    await page.getByRole('button', { name: 'Sign out' }).click();
    await expect(page.getByLabel('Password')).toBeVisible();
  });
}
