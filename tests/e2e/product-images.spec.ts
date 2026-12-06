import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';

test('seller can add and remove the published product thumbnail from the editor', async ({ page }) => {
  const { seller } = JSON.parse(
    readFileSync(join(process.env.CATALOG_E2E_FIXTURES ?? '', 'demo-accounts.json'), 'utf8'),
  );
  await page.goto('/login');
  await page.getByLabel('Email address').fill(seller.email);
  await page.getByLabel('Password').fill(seller.password);
  await page.getByRole('button', { name: 'Log in', exact: true }).click();

  const name = 'Wired optical mouse';
  await page.getByRole('button', { name: `Edit ${name}`, exact: true }).click();
  const photo = page.getByLabel('Product photo');
  await expect(photo).toBeVisible();
  await photo.setInputFiles({ name: 'invalid.txt', mimeType: 'text/plain', buffer: Buffer.from('test') });
  await expect(page.getByRole('alert')).toContainText('Choose a JPEG, PNG or WebP image.');
  await photo.setInputFiles({
    name: 'thumbnail.png',
    mimeType: 'image/png',
    buffer: Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGNQ9NoOAAGyASN496ZwAAAAAElFTkSuQmCC',
      'base64',
    ),
  });
  await expect(page.getByRole('status')).toContainText('Product photo saved.');
  await page.getByRole('link', { name: '/store/sharma-electronics' }).click();
  const thumbnail = page
    .getByRole('row')
    .filter({ has: page.getByRole('heading', { name, exact: true }) })
    .locator('img');
  await expect(thumbnail).toBeVisible();
  await expect.poll(() => thumbnail.evaluate((image: HTMLImageElement) => image.naturalWidth)).toBe(1);

  await page.goto('/seller');
  await page.getByRole('button', { name: `Edit ${name}`, exact: true }).click();
  await page.getByRole('button', { name: 'Remove photo' }).click();
  await expect(page.getByRole('status')).toContainText('Product photo removed.');
  await page.getByRole('link', { name: '/store/sharma-electronics' }).click();
  await expect(page.getByRole('heading', { name, exact: true })).toBeVisible();
  await expect(thumbnail).toHaveCount(0);
});
