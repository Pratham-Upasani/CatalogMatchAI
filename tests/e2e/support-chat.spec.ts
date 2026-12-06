import { expect, test } from '@playwright/test';

test('localhost keeps environment files out of the browser', async ({ request }) => {
  const response = await request.head('/.dev.vars.example');
  expect(response.status()).toBe(403);
});

test('homepage chat provides general guidance in place without listing storefronts', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Chat with us' }).click();
  const chat = page.getByRole('region', { name: 'CatalogMatchAI chat' });
  await chat.getByRole('textbox', { name: 'Message' }).fill('I need help with finding a catalogue');
  await chat.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(chat.getByRole('log')).toContainText('Ask your supplier to send you their storefront link.');
  await expect(chat.getByRole('log')).toContainText('Built-in guidance');
  await chat.getByRole('textbox', { name: 'Message' }).fill('Where do I upload my catalogue?');
  await chat.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(chat.getByRole('log')).toContainText('In your seller dashboard, open Import Excel or CSV.');
  await expect(page).toHaveURL(/\/$/);
  await expect(page.locator('a[href^="/store/"]')).toHaveCount(0);
});

test('shopping chat uses the open storefront catalogue', async ({ page }) => {
  await page.goto('/store/sharma-electronics?assistant=1');
  const message = page.getByRole('textbox', { name: 'Message assistant' });
  await expect(message).toBeFocused();
  await message.fill('Find 2 wired optical mice under ₹1,000');
  await page.getByRole('button', { name: 'Send message' }).click();
  await expect(page.getByRole('heading', { name: 'A purchase list that matches your request' })).toBeVisible();
  await expect(page.getByText('Local simulation · rules-based')).toHaveCount(0);
  await expect(page.getByText('Wired optical mouse × 2')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Review purchase list' })).toBeVisible();
  await page.getByRole('button', { name: 'Chat with this storefront' }).click();
  await expect(message).toBeFocused();
});

test('buyers can split a requested quantity across catalogue matches and review their own list', async ({
  page,
}) => {
  await page.setViewportSize({ width: 704, height: 627 });
  await page.goto('/store/sharma-electronics');
  const search = page.getByRole('textbox', { name: 'Search catalogue' });
  await search.fill('Find 4 mice under ₹5,000');
  await page.getByRole('button', { name: 'Search', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Review purchase list' })).toBeVisible();
  const alternatives = page.getByText('Catalogue matches and alternatives', { exact: true });
  await alternatives.click();
  const matches = page.locator('details').filter({ has: alternatives });
  const wiredQuantity = matches.getByRole('spinbutton', { name: 'Quantity to add for Wired optical mouse' });
  const wirelessQuantity = matches.getByRole('spinbutton', { name: 'Quantity to add for Wireless mouse' });
  await expect(wiredQuantity).toHaveValue('1');
  await matches.getByRole('button', { name: 'Add Wired optical mouse to list' }).click();
  await wirelessQuantity.fill('61');
  await matches.getByRole('button', { name: 'Add Wireless mouse to list' }).click();
  const cart = page.getByRole('complementary', { name: 'Your purchase list' });
  await expect(cart.getByText('Wireless mouse')).toHaveCount(0);
  await wirelessQuantity.fill('3');
  await matches.getByRole('button', { name: 'Add Wireless mouse to list' }).click();
  await expect(wirelessQuantity).toHaveAttribute('max', '57');
  await expect(cart.getByRole('spinbutton', { name: 'Quantity for Wired optical mouse' })).toHaveValue('1');
  await expect(cart.getByRole('spinbutton', { name: 'Quantity for Wireless mouse' })).toHaveValue('3');
  await expect(cart.getByText('₹2,847')).toBeVisible();
  await expect(page.getByText('Local simulation · rules-based')).toHaveCount(0);
  for (const width of [704, 1080]) {
    await page.setViewportSize({ width, height: 627 });
    const resultsBox = await matches.boundingBox();
    const cartBox = await cart.boundingBox();
    if (!resultsBox || !cartBox)
      throw new Error(`Expected visible search results and purchase list at ${width}px.`);
    expect(cartBox.y).toBeGreaterThanOrEqual(resultsBox.y + resultsBox.height);
  }
  await cart.getByRole('button', { name: 'Review selected products' }).click();
  const review = page.getByRole('region', { name: 'Enquiry review' });
  await expect(review.getByText('Wired optical mouse × 1')).toBeVisible();
  await expect(review.getByText('Wireless mouse × 3')).toBeVisible();
  await expect(review.getByText('₹2,847')).toBeVisible();

  await search.fill('Find 200 mice');
  await page.getByRole('button', { name: 'Search', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'These results cover part of your request' })).toBeVisible();
  await expect(matches.getByRole('button', { name: 'Add Wireless mouse to list' })).toBeEnabled();
});

test('a visitor sends two messages to the configured chat workflow', async ({ page }) => {
  await page.goto('/');
  const launcher = page.getByRole('button', { name: 'Chat with us' });
  await expect(launcher).toBeVisible();
  await launcher.click();
  const chat = page.getByRole('region', { name: 'CatalogMatchAI chat' });
  const message = chat.getByRole('textbox', { name: 'Message' });
  await message.fill('How do I browse a product?');
  await chat.getByRole('button', { name: 'Send' }).click();
  await expect(chat.getByRole('log')).toContainText('Test workflow: How do I browse a product?');
  await message.fill('What if I don’t have the link?');
  await chat.getByRole('button', { name: 'Send' }).click();
  await expect(chat.getByRole('log')).toContainText('Same session: What if I don’t have the link?');
  await expect(page).toHaveURL(/\/$/);
  await expect(chat.locator('a[href^="/store/"]')).toHaveCount(0);
});
