import { expect, test } from '@playwright/test';

test('visitors can read the configured contact details as plain text', async ({ page }) => {
  await page.goto('/store/sharma-electronics');
  const footer = page.getByRole('contentinfo');
  await expect(footer.getByRole('link')).toHaveText(['Plans', 'Contact us']);
  const contact = footer.getByRole('link', { name: 'Contact us' });
  await expect(contact).toBeVisible();
  await contact.click();
  await expect(page).toHaveURL(/\/contact$/);
  await expect(page.getByRole('heading', { name: 'Contact us' })).toBeVisible();
  await expect(page.getByText('Demo Support', { exact: true })).toBeVisible();
  await expect(page.getByText('support@catalogmatch.test', { exact: true })).toBeVisible();
  await expect(page.getByText('+91 0000000000', { exact: true })).toBeVisible();
  await expect(page.getByRole('main').getByRole('link')).toHaveCount(0);
});
