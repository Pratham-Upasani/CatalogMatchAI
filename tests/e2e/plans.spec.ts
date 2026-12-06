import { expect, test } from '@playwright/test';

test('suppliers can compare all four plans on a dedicated page', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('navigation', { name: 'Main navigation' }).getByRole('link', { name: 'Plans' }).click();
  await expect(page).toHaveURL(/\/plans$/);
  await page.reload();

  const main = page.getByRole('main');
  await expect(main.getByRole('heading', { name: 'Supplier plans' })).toBeVisible();
  for (const [name, price, products, requests] of [
    ['Free', '₹0', '50', '100'],
    ['Starter', '₹500', '250', '250'],
    ['Growth', '₹1,000', '1,000', '500'],
    ['Scale', '₹2,000', '20,000', '1,500'],
  ]) {
    const plan = main.getByRole('article', { name, exact: true });
    await expect(plan.getByText(price, { exact: true })).toBeVisible();
    const limits = plan.getByRole('definition');
    await expect(limits).toHaveText([products, requests]);
    const buy = plan.getByRole('button', { name: 'Buy', exact: true });
    if (name === 'Free') await expect(buy).toHaveCount(0);
    else {
      await expect(buy).toBeVisible();
      await expect(buy).toBeDisabled();
    }
  }
  await expect(main.getByRole('button')).toHaveCount(3);
  await expect(main.getByRole('heading', { name: 'Included with every plan' })).toHaveCount(0);
  await expect(main.getByText('During the prototype, an administrator assigns plans.')).toHaveCount(0);
  await expect(main.getByRole('link')).toHaveCount(0);
});
