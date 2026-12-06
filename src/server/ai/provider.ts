import { z } from 'zod';
import { DomainError, type PurchaseRequest, toPaise } from '../../shared/domain';
import type { Bindings } from '../core';

export type ToolCall = { id: string; name: string; args: string };
export type Message =
  | { role: 'system' | 'user'; content: string }
  | {
      role: 'assistant';
      content: string | null;
      tool_calls?: { id: string; type: 'function'; function: { name: string; arguments: string } }[];
    }
  | { role: 'tool'; tool_call_id: string; content: string };
export type Tool = {
  type: 'function';
  function: { name: string; description: string; parameters: Record<string, unknown> };
};
export interface Completion {
  calls: ToolCall[];
  usage?: { input: number; output: number };
}
export interface ModelProvider {
  readonly name: string;
  readonly mode: 'live' | 'simulated';
  complete(messages: Message[], tools: Tool[], signal: AbortSignal): Promise<Completion>;
}
const limits = { outputTokens: 384 };
export const maxOutputTokens = limits.outputTokens;

const completionSchema = z.object({
  choices: z
    .array(
      z.object({
        message: z.object({
          tool_calls: z
            .array(
              z.object({
                id: z.string().max(160),
                type: z.literal('function'),
                function: z.object({ name: z.string().max(80), arguments: z.string().max(4000) }),
              }),
            )
            .nullish(),
        }),
      }),
    )
    .min(1),
  usage: z
    .object({ prompt_tokens: z.number().int().nonnegative(), completion_tokens: z.number().int().nonnegative() })
    .nullish(),
});

export function compatibleProvider(
  configuration: { name: string; baseUrl: string; model: string; key?: string },
  send = fetch,
): ModelProvider {
  return {
    name: configuration.name,
    mode: 'live',
    async complete(messages, tools, signal) {
      const response = await send(`${configuration.baseUrl.replace(/\/+$/, '')}/chat/completions`, {
        method: 'POST',
        signal,
        headers: {
          'content-type': 'application/json',
          ...(configuration.key ? { authorization: `Bearer ${configuration.key}` } : {}),
        },
        body: JSON.stringify({
          model: configuration.model,
          messages,
          tools,
          max_tokens: limits.outputTokens,
          temperature: 0,
        }),
      });
      if (!response.ok)
        throw new DomainError('Live AI is temporarily unavailable. Try again or browse products.', 503);
      const result = completionSchema.safeParse(await response.json());
      if (!result.success) throw new DomainError('The AI provider returned an unsupported response.', 503);
      return {
        calls: (result.data.choices[0].message.tool_calls ?? []).map((call) => ({
          id: call.id,
          name: call.function.name,
          args: call.function.arguments,
        })),
        usage: result.data.usage
          ? { input: result.data.usage.prompt_tokens, output: result.data.usage.completion_tokens }
          : undefined,
      };
    },
  };
}

export function parseLocalRequest(prompt: string, prior?: PurchaseRequest): PurchaseRequest | null {
  const budgetMatch =
    /(?:budget\s*(?:is|of|of up to|hai|:)?\s*|under\s+|within\s+|up to\s+|below\s+)(?:₹\s*|rs\.?\s*|inr\s*)?([\d,]+(?:\.\d{1,2})?)\s*(lakh|lakhs|lac|k)?/i.exec(
      prompt,
    );
  const limit = budgetMatch && toPaise(budgetMatch[1]);
  const unit = budgetMatch?.[2]?.toLowerCase();
  const budgetPaise = limit ? limit * (unit === 'k' ? 1000 : unit ? 100_000 : 1) : (prior?.budgetPaise ?? null);
  const quantityOnly =
    /^(?:make (?:it|that) |quantity\s*(?:of|:)?\s*|sirf )([\d]+)(?:\s+(?:each|units|pcs))?\s*[.!]?$/i.exec(
      prompt.trim(),
    );
  if (quantityOnly && prior)
    return { items: prior.items.map((item) => ({ ...item, quantity: Number(quantityOnly[1]) })), budgetPaise };
  if (
    prior &&
    /^(?:(?:set|change|raise|lower|and|new)\s+)?(?:(?:the|our|my)\s+)?(?:budget|under|within|up to)\b/i.test(
      prompt,
    ) &&
    budgetMatch
  )
    return { ...prior, budgetPaise };
  const productText = prompt
    .replace(/\b(?:(?:our|my|a|the)\s+)?(?:monthly\s+)?(?:budget|under|within|below|up to)\b[\s\S]*/i, '')
    .replace(
      /^.*?\b(?:bulk buy|buy|need(?:\s+to\s+(?:bulk\s+)?buy)?|want(?:\s+to\s+(?:bulk\s+)?buy)?|looking for|find|search for|compare|show me|recommend)\s+/i,
      '',
    )
    .replace(/\bor more items.*$/i, '')
    .replace(/\b(?:mujhe|hame|hume|chahiye|dijiye|dikhao|please|kharidna hai)\b|(?:मुझे|हमें|चाहिए)/gi, '');
  const items = productText.split(/\s*(?:[,+;\n]|\band\b|\baur\b|\bversus\b|\bvs\.?\b|और)\s*/i).flatMap((raw) => {
    let term = raw.trim().replace(/^[.\s-]+|[.?!\s-]+$/g, '');
    if (!term) return [];
    const isSpecification = /^\d+(?:\.\d+)?\s*(?:gb|tb|mb|inch|mm|cm|hz|w)\b/i.test(term);
    const amount = isSpecification ? null : /^(\d+)\s*(?:x\s+|pcs\b\s*|pieces of\s+|units of\s+|\s+)/i.exec(term);
    if (amount) term = term.slice(amount[0].length).trim();
    return term ? [{ query: term.slice(0, 120), quantity: amount ? Number(amount[1]) : 1 }] : [];
  });
  return items.length && items.length <= 8 ? { items, budgetPaise } : null;
}

export function simulatedProvider(
  prompt: string,
  prior?: PurchaseRequest,
  known: string[] = [],
  selected: { id: string; quantity: number }[] = [],
): ModelProvider {
  let called = false;
  return {
    name: 'local-rules',
    mode: 'simulated',
    async complete() {
      if (called) return { calls: [] };
      called = true;
      const call = (name: string, args: unknown) => ({
        calls: [{ id: 'local-1', name, args: JSON.stringify(args) }],
      });
      if (
        selected.length &&
        /^(?:prepare|draft|review)\b.*\b(?:enquiry|quote|purchase list|list)\b/i.test(prompt)
      ) {
        return call('prepare_enquiry', { products: selected });
      }
      if (selected.length && /^(?:(?:please\s+)?(?:validate|check|confirm)\b).*\bstock\b/i.test(prompt)) {
        return call('validate_stock', { products: selected });
      }
      if (known.length && /^compare\s+(?:these|those|them|the results)\b/i.test(prompt))
        return call('compare_products', { ids: known.slice(-6) });
      if (prior && /^(?:show|find|recommend)\s+(?:me\s+)?(?:cheaper|alternatives)\b/i.test(prompt))
        return call('recommend_alternatives', prior);
      const intent = parseLocalRequest(prompt, prior);
      return intent ? call('optimize_budget', intent) : { calls: [] };
    },
  };
}

export function configuredProvider(env: Bindings) {
  const mode = env.AI_PROVIDER;
  if (mode !== 'workers-ai' && mode !== 'openai-compatible') return null;
  if (!env.AI_BASE_URL || !env.AI_MODEL || (mode === 'workers-ai' && !env.AI_API_KEY)) return null;
  if (!URL.canParse(env.AI_BASE_URL)) return null;
  const base = new URL(env.AI_BASE_URL);
  if (
    base.protocol !== 'https:' &&
    (env.APP_ENV !== 'local' ||
      base.protocol !== 'http:' ||
      !['localhost', '127.0.0.1', '[::1]'].includes(base.hostname))
  )
    return null;
  return compatibleProvider({ name: mode, baseUrl: base.toString(), model: env.AI_MODEL, key: env.AI_API_KEY });
}
