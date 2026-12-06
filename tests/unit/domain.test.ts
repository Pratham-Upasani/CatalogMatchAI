import { describe, expect, it } from 'vitest';
import { mappingSchema, normalizeProduct, type Product, toPaise } from '../../src/shared/domain';
import { suggestMapping } from '../../src/shared/imports';
import { parseLocalRequest } from '../../src/server/ai/provider';
import { chooseBundle } from '../../src/server/quotes';

const item: Product = {
  id: 'mouse-a',
  name: 'Optical mouse',
  sku: 'M1',
  stock: 30,
  pricePaise: 45000,
  category: '',
  specs: '',
  variant: '',
};
describe('catalogue normalization', () => {
  it('uses integer paise for Indian currency formatting and rejects ambiguous values', () => {
    expect(toPaise('₹1,50,000.50')).toBe(15000050);
    expect(toPaise('1,2,3')).toBeNull();
    expect(toPaise('2.0001')).toBeNull();
    expect(toPaise(-1)).toBeNull();
  });
  it('normalizes SKU duplicates, validates price and whole stock, and requires a name', () => {
    const product = { name: 'USB Drive', sku: ' USB-1 ', price: 500, stock: 0 };
    expect(normalizeProduct(product).identity).toBe(normalizeProduct({ ...product, sku: 'usb-1' }).identity);
    expect(() => normalizeProduct({ ...product, name: '' })).toThrow('Missing product name');
    expect(() => normalizeProduct({ ...product, price: 'free' })).toThrow('Invalid price');
    expect(() => normalizeProduct({ ...product, stock: '2.5' })).toThrow('Invalid stock');
  });
  it('suggests mixed headers and requires a one-to-one mapping', () => {
    expect(suggestMapping(['Item Code', 'Available Stock', 'Item Name', 'Wholesale Price'])).toEqual({
      sku: 0,
      stock: 1,
      name: 2,
      price: 3,
    });
    expect(mappingSchema.safeParse({ name: 0, price: 0, stock: 2 }).success).toBe(false);
  });
  it('suggests Cost when there is no explicit selling price and leaves unfamiliar headers open', () => {
    expect(suggestMapping(['Name', 'Cost', 'Ready to dispatch'])).toEqual({ name: 0, price: 1 });
    expect(suggestMapping(['Name', 'Cost', 'Wholesale Price', 'Qty'])).toEqual({ name: 0, price: 2, stock: 3 });
  });
});

describe('quoted purchases', () => {
  it('keeps leading storage capacity as a specification rather than a quantity', () => {
    expect(parseLocalRequest('32 GB USB drive')).toMatchObject({
      items: [{ query: '32 GB USB drive', quantity: 1 }],
    });
  });
  it('optimizes across competing quantities without allocating the same stock twice', () => {
    const expensive = { ...item, id: 'mouse-b', stock: 100, pricePaise: 50000 };
    const matches = [
      { query: 'mouse', quantity: 30, choices: [item, expensive] },
      { query: 'mouse', quantity: 30, choices: [item] },
    ];
    expect(chooseBundle(matches, 3000000)).toMatchObject({
      outcome: 'complete',
      totalPaise: 2850000,
      lines: [{ id: 'mouse-b' }, { id: 'mouse-a' }],
    });
    expect(chooseBundle(matches, 100000)).toMatchObject({ outcome: 'over-budget', totalPaise: 2850000 });
  });
  it('retains product quantities when the buyer changes budget or asks for fewer units', () => {
    const original = parseLocalRequest(
      'We want to buy 30 mouses, 30 keyboards, 25 USB drives. Our monthly budget is ₹1,50,000.',
    );
    expect(original).toMatchObject({
      items: [{ quantity: 30 }, { quantity: 30 }, { quantity: 25 }],
      budgetPaise: 15000000,
    });
    expect(parseLocalRequest('Budget is ₹40,000', original ?? undefined)).toEqual({
      ...original,
      budgetPaise: 4000000,
    });
    expect(
      parseLocalRequest('Make it 20 each', original ?? undefined)?.items.every((line) => line.quantity === 20),
    ).toBe(true);
  });
});
