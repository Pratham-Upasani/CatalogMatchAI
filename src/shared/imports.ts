import { normalize, type ProductField } from './domain';

const aliases: Record<ProductField, string[]> = {
  name: [
    'product name',
    'item name',
    'product',
    'item',
    'name',
    'material',
    'article',
    'particulars',
    'description',
    'उत्पाद',
    'सामान',
  ],
  sku: ['sku', 'sku code', 'item code', 'product code', 'code', 'article no', 'part number', 'barcode'],
  price: [
    'price',
    'unit price',
    'selling price',
    'sale price',
    'wholesale price',
    'rate',
    'unit rate',
    'price inr',
    'mrp',
    'कीमत',
    'दाम',
    'cost',
    'unit cost',
  ],
  stock: [
    'stock',
    'available stock',
    'qty',
    'quantity',
    'stock qty',
    'stock quantity',
    'available',
    'on hand',
    'inventory',
    'मात्रा',
  ],
  category: ['category', 'department', 'group', 'product category'],
  variant: ['variant', 'variation', 'size', 'pack size', 'pack', 'model', 'colour', 'color'],
  specs: ['specs', 'specifications', 'details', 'product description', 'remarks', 'description'],
};

export function suggestMapping(headers: string[]) {
  const cleaned = headers.map(normalize);
  const mapping: Partial<Record<ProductField, number>> = {};
  const used = new Set<number>();
  for (const [field, names] of Object.entries(aliases) as [ProductField, string[]][]) {
    const column = names
      .map((name) => cleaned.findIndex((header, index) => header === name && !used.has(index)))
      .find((index) => index >= 0);
    if (column !== undefined) {
      mapping[field] = column;
      used.add(column);
    }
  }
  return mapping;
}
