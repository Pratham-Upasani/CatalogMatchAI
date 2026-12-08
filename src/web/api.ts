import type { Plan, Product, QuoteLine } from '../shared/domain';

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly details?: unknown,
    readonly code?: string,
  ) {
    super(message);
  }
}

export async function api<T>(path: string, method = 'GET', data?: unknown): Promise<T> {
  const file = data instanceof Blob ? data : undefined;
  const response = await fetch(`/api${path}`, {
    method,
    headers: data === undefined ? undefined : { 'Content-Type': file?.type || 'application/json' },
    body: file ?? (data === undefined ? undefined : JSON.stringify(data)),
  });
  const result: unknown = response.status === 204 ? undefined : await response.json();
  if (!response.ok) {
    const failure = result as { error?: string; message?: string; details?: unknown; code?: string };
    throw new ApiError(
      failure.error || failure.message || 'Request failed.',
      response.status,
      failure.details,
      failure.code,
    );
  }
  return result as T;
}

export type Me = {
  user: { id: string; name: string; email: string; emailVerified: boolean } | null;
  store: { id: string; slug: string; name: string; ownerName: string; catalogueCount: number } | null;
  admin: boolean;
  businessAccount: boolean;
};
export interface Integrations {
  google: boolean;
  supplierEmailVerification: boolean;
  email: 'local-inbox' | 'api' | 'disabled';
  ai: string;
}
export interface Catalogue {
  id: string;
  name: string;
  productCount: number;
}
export interface SellerProduct extends Product {
  catalogueId: string;
}
export interface SellerSummary {
  store: {
    id: string;
    slug: string;
    name: string;
    owner_name: string;
    phone: string;
    category: string;
    gstin?: string;
    plan: Plan;
    product_limit: number;
  };
  productCount: number;
  pending: number;
  plan: { dailyTurns: number; dailyTokens: number };
  aiUsage: {
    provider: string;
    turns: number;
    model_calls: number;
    input_tokens: number;
    output_tokens: number;
    estimated_calls: number;
  }[];
}
export interface Enquiry {
  id: string;
  lines: string;
  total_paise: number;
  status: 'pending' | 'accepted' | 'declined';
  buyer_name?: string;
  buyer_email?: string;
  buyer_phone?: string;
  store_name?: string;
  slug?: string;
  seller_phone?: string;
  created_at: number;
}
export const linesOf = (enquiry: Enquiry): QuoteLine[] => JSON.parse(enquiry.lines);
export const uiError = (error: unknown) => (error instanceof Error ? error.message : 'Something went wrong.');
