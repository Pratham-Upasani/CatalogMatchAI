import { expect, test } from '@playwright/test';

test('visitors can read the configured contact details as plain text', async ({ page }) => {
  const navigation = page.getByRole('navigation', { name: 'Main navigation' });
  const plans = navigation.getByRole('link', { name: 'Plans', exact: true });
  const contact = navigation.getByRole('link', { name: 'Contact us', exact: true });
  await page.goto('/login');
  await expect(plans).toBeVisible();
  await expect(contact).toBeVisible();
  await expect(page.getByRole('contentinfo')).toHaveCount(0);
  await page.goto('/store/sharma-electronics');
  await expect(plans).toBeVisible();
  await expect(contact).toBeVisible();
  await expect(page.getByRole('contentinfo')).toHaveCount(0);
  await contact.click();
  await expect(page).toHaveURL(/\/contact$/);
  await expect(page.getByRole('heading', { name: 'Contact us' })).toBeVisible();
  await expect(page.getByText('Demo Support', { exact: true })).toBeVisible();
  await expect(page.getByText('support@catalogmatch.test', { exact: true })).toBeVisible();
  await expect(page.getByText('+91 0000000000', { exact: true })).toBeVisible();
  await expect(page.getByRole('main').getByRole('link')).toHaveCount(0);
});
