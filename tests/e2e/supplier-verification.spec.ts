import { expect, test } from '@playwright/test';

test('supplier signup aligns credential inputs and stacks them on narrow screens', async ({ page }) => {
  await page.setViewportSize({ width: 786, height: 645 });
  await page.route('**/api/integrations', (route) =>
    route.fulfill({ json: { email: 'api', supplierEmailVerification: true } }),
  );
  await page.goto('/register');
  const email = page.getByLabel('Email address');
  const password = page.getByLabel('Password');
  const emailBox = await email.boundingBox();
  const passwordBox = await password.boundingBox();
  expect(emailBox).not.toBeNull();
  expect(passwordBox).not.toBeNull();
  expect(emailBox?.y).toBe(passwordBox?.y);
  expect(emailBox?.height).toBe(passwordBox?.height);
  await expect(page.getByText('At least 12 characters.')).toBeVisible();

  await page.setViewportSize({ width: 390, height: 645 });
  const mobileEmail = await email.boundingBox();
  const mobilePassword = await password.boundingBox();
  expect(mobileEmail).not.toBeNull();
  expect(mobilePassword).not.toBeNull();
  expect(mobileEmail?.x).toBe(mobilePassword?.x);
  expect(mobilePassword?.y).toBeGreaterThan((mobileEmail?.y ?? 0) + (mobileEmail?.height ?? 0));
});

test('hosted signup prompts for email verification before opening a storefront', async ({ page }) => {
  await page.route('**/api/integrations', (route) =>
    route.fulfill({ json: { email: 'api', supplierEmailVerification: true } }),
  );
  await page.route('**/api/auth/sign-up/email', (route) => {
    expect(route.request().postDataJSON()).toMatchObject({ callbackURL: '/login?verified=1' });
    return route.fulfill({ json: { token: null } });
  });
  const storeRequests: string[] = [];
  await page.route('**/api/seller/store', (route) => {
    storeRequests.push(route.request().method());
    return route.fulfill({ status: 401, json: { error: 'Sign in to continue.' } });
  });

  await page.goto('/register');
  await page.getByLabel('Owner’s full name').fill('Supplier Test');
  await expect(page.getByLabel('Business name')).toHaveCount(0);
  await page.getByLabel('Email address').fill('supplier@example.test');
  await page.getByLabel('Password').fill('test-password-123');
  await page.getByRole('button', { name: 'Create business account' }).click();
  await expect(page.getByRole('status')).toContainText('Check your inbox');
  expect(storeRequests).toEqual([]);
  await page.getByRole('link', { name: 'Go to login' }).click();
  await expect(page.getByLabel('Email address')).toHaveValue('supplier@example.test');
});

test('login explains how to verify an existing account and handles an expired link', async ({ page }) => {
  await page.route('**/api/auth/sign-in/email', (route) => {
    expect(route.request().postDataJSON()).toMatchObject({ callbackURL: '/login?verified=1' });
    return route.fulfill({ status: 403, json: { code: 'EMAIL_NOT_VERIFIED', message: 'Email not verified' } });
  });
  await page.goto('/login?verified=1&error=TOKEN_EXPIRED');
  await expect(page.getByRole('alert')).toContainText('expired');
  await page.getByLabel('Email address').fill('supplier@example.test');
  await page.getByLabel('Password').fill('test-password-123');
  await page.getByRole('button', { name: 'Log in', exact: true }).click();
  await expect(page.getByRole('status')).toContainText('new verification email');
});
