import { z } from 'zod';
import { maxPurchaseQuantity } from './catalogue-display';

export { formatPrice, plans } from './catalogue-display';

export const planSchema = z.enum(['free', 'starter', 'growth', 'scale']);
export type Plan = z.infer<typeof planSchema>;
export const identifier = z.string().uuid();
export const emailField = z.email().max(254);
export const phoneField = z
  .string()
  .trim()
  .regex(/^\+?[\d ()-]{8,19}$/)
  .refine((value) => {
    const digits = value.replace(/\D/g, '').length;
    return digits >= 8 && digits <= 15;
  }, 'Enter a phone number with 8–15 digits.');
export const businessSchema = z.object({
  ownerName: z.string().trim().min(2).max(120),
  name: z.string().trim().min(2).max(120),
  phone: phoneField,
  category: z.string().trim().min(2).max(80),
  gstin: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^\d{2}[A-Z]{5}\d{4}[A-Z][A-Z\d]Z[A-Z\d]$/)
    .or(z.literal(''))
    .optional(),
});
export const productFields = ['name', 'sku', 'price', 'stock', 'category', 'variant', 'specs'] as const;
export type ProductField = (typeof productFields)[number];
export const productInput = z.object({
  name: z.string().trim().min(1, 'Missing product name.').max(180),
  sku: z.string().trim().max(80).default(''),
  variant: z.string().trim().max(100).default(''),
  category: z.string().trim().max(80).default(''),
  specs: z.string().trim().max(500).default(''),
  price: z.union([z.string().max(36), z.number()]),
  stock: z.union([z.string().max(20), z.number()]),
});
export const mappingSchema = z
  .object({
    name: z.number().int().min(0).max(99),
    price: z.number().int().min(0).max(99),
    stock: z.number().int().min(0).max(99),
    sku: z.number().int().min(0).max(99).optional(),
    category: z.number().int().min(0).max(99).optional(),
    variant: z.number().int().min(0).max(99).optional(),
    specs: z.number().int().min(0).max(99).optional(),
  })
  .refine(
    (mapping) =>
      new Set(Object.values(mapping).filter((value) => value !== undefined)).size ===
      Object.values(mapping).filter((value) => value !== undefined).length,
    'Choose a different column for each field.',
  );

export const wantedItem = z.object({
  query: z.string().trim().min(1).max(120),
  quantity: z.number().int().min(1).max(maxPurchaseQuantity),
});
export const purchaseRequest = z.object({
  items: z.array(wantedItem).min(1).max(8),
  budgetPaise: z.number().int().positive().max(100_000_000_000_000).nullable().default(null),
});
export type PurchaseRequest = z.infer<typeof purchaseRequest>;
export const selectionSchema = z
  .array(z.object({ id: identifier, quantity: wantedItem.shape.quantity }))
  .min(1)
  .max(8);

export interface Product {
  id: string;
  imageUrl?: string | null;
  sku: string;
  name: string;
  variant: string;
  category: string;
  specs: string;
  pricePaise: number;
  stock: number;
}
export interface QuoteLine extends Product {
  quantity: number;
  linePaise: number;
}
export interface Quote {
  id: string;
  lines: QuoteLine[];
  totalPaise: number;
}
export interface Match {
  query: string;
  quantity: number;
  choices: Product[];
  selectedId?: string;
}
export interface Recommendation {
  matches: Match[];
  lines: QuoteLine[];
  totalPaise: number;
  budgetPaise: number | null;
  outcome: 'complete' | 'partial' | 'over-budget' | 'no-match';
}
export class DomainError extends Error {
  constructor(
    message: string,
    readonly status: 400 | 401 | 403 | 404 | 409 | 413 | 429 | 503 = 400,
    readonly details?: unknown,
  ) {
    super(message);
  }
}

export function normalize(value: string) {
  return value
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ')
    .trim();
}

export function toPaise(value: string | number) {
  if (typeof value === 'number') {
    const paise = Math.round(value * 100);
    if (!Number.isFinite(value) || Math.abs(value * 100 - paise) > 0.0001 || paise < 1 || paise > 10_000_000_000)
      return null;
    return paise;
  }
  const clean = value
    .trim()
    .replace(/^(?:₹|inr\s*|rs\.?\s*)/i, '')
    .trim();
  if (!/^(?:(?:\d+)|(?:\d{1,3}(?:,\d{3})+)|(?:\d{1,2}(?:,\d{2})*,\d{3}))(?:\.\d{1,2})?$/.test(clean)) return null;
  return toPaise(Number(clean.replaceAll(',', '')));
}

export function normalizeProduct(raw: unknown) {
  const parsed = productInput.safeParse(raw);
  if (!parsed.success)
    throw new DomainError(
      parsed.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`).join(' '),
    );
  const { price, stock, ...fields } = parsed.data;
  const pricePaise = toPaise(price);
  if (pricePaise === null)
    throw new DomainError('Invalid price. Enter a positive INR amount with at most two decimal places.');
  const stockCount = typeof stock === 'number' ? stock : /^\d+$/.test(stock.trim()) ? Number(stock) : NaN;
  if (!Number.isInteger(stockCount) || stockCount < 0 || stockCount > 1_000_000_000)
    throw new DomainError('Invalid stock. Enter a non-negative whole number.');
  const identity = fields.sku
    ? `sku:${fields.sku.normalize('NFKC').toLowerCase()}`
    : `name:${normalize(fields.name)}:${normalize(fields.variant)}`;
  if (!normalize(fields.name)) throw new DomainError('Enter a product name containing a letter or number.');
  return {
    ...fields,
    pricePaise,
    stock: stockCount,
    identity,
    searchTerms: normalize([fields.name, fields.sku, fields.variant, fields.category, fields.specs].join(' ')),
  };
}
export type NormalizedProduct = ReturnType<typeof normalizeProduct>;
