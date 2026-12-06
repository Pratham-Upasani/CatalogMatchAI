import {
  DomainError,
  type Match,
  normalize,
  type Product,
  type PurchaseRequest,
  type Quote,
  type QuoteLine,
  type Recommendation,
} from '../shared/domain';
import { findProducts, publicColumns } from './catalogue';
import { id, now } from './core';
import type { Database } from './db';

export type Selection = { id: string; quantity: number }[];
const synonyms: Record<string, string> = {
  mice: 'mouse',
  mouses: 'mouse',
  keyboards: 'keyboard',
  laptops: 'laptop',
  drives: 'drive',
  pendrive: 'usb drive',
  pendrives: 'usb drive',
  'pen drive': 'usb drive',
  'pen drives': 'usb drive',
  'flash drive': 'usb drive',
  'flash drives': 'usb drive',
  माउस: 'mouse',
  कीबोर्ड: 'keyboard',
  लैपटॉप: 'laptop',
};
export const itemTerm = (input: string) => {
  const words = normalize(input);
  return (
    synonyms[words] ??
    words
      .split(' ')
      .map((word) => synonyms[word] ?? word)
      .join(' ')
  );
};

export async function getProducts(db: Database, storeId: string, ids: string[]) {
  if (!ids.length) return [];
  return (
    await db
      .prepare(`SELECT ${publicColumns} FROM published_products p WHERE p.store_id=$1 AND p.id=ANY($2::text[])`)
      .bind(storeId, ids)
      .all<Product>()
  ).results;
}

export function makeLine(product: Product, quantity: number): QuoteLine {
  const linePaise = product.pricePaise * quantity;
  if (!Number.isSafeInteger(linePaise)) throw new DomainError('This quantity exceeds supported quote totals.');
  return { ...product, quantity, linePaise };
}

export function sumLines(lines: QuoteLine[]) {
  const total = lines.reduce((sum, item) => sum + item.linePaise, 0);
  if (!Number.isSafeInteger(total)) throw new DomainError('The purchase list exceeds supported quote totals.');
  return total;
}

export async function priceSelection(db: Database, storeId: string, selection: Selection) {
  const quantities = new Map<string, number>();
  for (const { id, quantity } of selection) quantities.set(id, (quantities.get(id) ?? 0) + quantity);
  const products = new Map(
    (await getProducts(db, storeId, [...quantities.keys()])).map((product) => [product.id, product]),
  );
  const lines = [...quantities].map(([productId, quantity]) => {
    const product = products.get(productId);
    if (!product) throw new DomainError('A selected product is no longer available in this storefront.', 409);
    if (product.stock < quantity)
      throw new DomainError(
        `Only ${product.stock} units of ${product.name} are available. Review your quantities.`,
        409,
      );
    return makeLine(product, quantity);
  });
  return { lines, totalPaise: sumLines(lines) };
}

export function chooseBundle(matches: Match[], budgetPaise: number | null): Recommendation {
  const choices = matches.map(({ choices, quantity }) =>
    choices
      .filter((choice) => choice.stock >= quantity)
      .sort((a, b) => a.pricePaise - b.pricePaise || a.id.localeCompare(b.id))
      .slice(0, 4),
  );
  let best: QuoteLine[] = [];
  let bestTotal = Infinity;
  let explored = 0;
  const used = new Map<string, number>();
  const selected: QuoteLine[] = [];
  const walk = (index: number, cost: number) => {
    if (++explored > 1024 || cost >= bestTotal) return;
    if (index === choices.length) {
      best = [...selected];
      bestTotal = cost;
      return;
    }
    const quantity = matches[index].quantity;
    for (const product of choices[index]) {
      const prior = used.get(product.id) ?? 0;
      if (prior + quantity > product.stock) continue;
      used.set(product.id, prior + quantity);
      selected.push(makeLine(product, quantity));
      walk(index + 1, cost + product.pricePaise * quantity);
      selected.pop();
      used.set(product.id, prior);
    }
  };
  if (choices.every((group) => group.length)) walk(0, 0);
  const within = best.length > 0 && (budgetPaise === null || bestTotal <= budgetPaise);
  const matchesWithSelection = matches.map((match, index) => ({
    ...match,
    selectedId: within ? best[index].id : undefined,
  }));
  const merged = new Map<string, QuoteLine>();
  for (const line of best)
    merged.set(line.id, makeLine(line, line.quantity + (merged.get(line.id)?.quantity ?? 0)));
  return {
    matches: matchesWithSelection,
    lines: [...merged.values()],
    totalPaise: sumLines([...merged.values()]),
    budgetPaise,
    outcome: within
      ? 'complete'
      : best.length
        ? 'over-budget'
        : matches.some((match) => match.choices.length)
          ? 'partial'
          : 'no-match',
  };
}

export async function recommend(db: Database, storeId: string, input: PurchaseRequest) {
  const matches = await Promise.all(
    input.items.map(async ({ query, quantity }) => {
      const choices = await findProducts(db, storeId, itemTerm(query), 12, query);
      return {
        query,
        quantity,
        choices: choices
          .sort((a, b) => Number(b.stock >= quantity) - Number(a.stock >= quantity) || a.pricePaise - b.pricePaise)
          .slice(0, 6),
      };
    }),
  );
  return chooseBundle(matches, input.budgetPaise);
}

export async function createQuote(
  db: Database,
  storeId: string,
  visitorId: string,
  selection: Selection,
): Promise<Quote> {
  const quote = { id: id(), ...(await priceSelection(db, storeId, selection)) };
  await db
    .prepare(
      'INSERT INTO quotes(store_id,id,visitor_id,lines,total_paise,expires_at) VALUES ($1,$2,$3,$4::jsonb,$5,$6)',
    )
    .bind(storeId, quote.id, visitorId, JSON.stringify(quote.lines), quote.totalPaise, now() + 1800)
    .run();
  return quote;
}
