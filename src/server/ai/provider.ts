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

const standardToolCall = z.object({
  id: z.string().max(160),
  type: z.literal('function'),
  function: z.object({ name: z.string().min(1).max(80), arguments: z.string().max(4000) }),
});
const usageSchema = z.object({
  prompt_tokens: z.number().int().nonnegative(),
  completion_tokens: z.number().int().nonnegative(),
});
const completionSchema = z.object({
  choices: z.array(z.object({ message: z.object({ tool_calls: z.array(standardToolCall).nullish() }) })).min(1),
  usage: usageSchema.nullish(),
});
const bindingSchema = z.object({
  response: z.string().nullish(),
  tool_calls: z
    .array(
      z.union([
        standardToolCall,
        z.object({
          name: z.string().min(1).max(80),
          arguments: z.union([z.string().max(4000), z.record(z.string(), z.unknown())]),
        }),
      ]),
    )
    .nullish(),
  usage: usageSchema.nullish(),
});

function tokenUsage(usage: z.infer<typeof usageSchema> | null | undefined) {
  return usage ? { input: usage.prompt_tokens, output: usage.completion_tokens } : undefined;
}

export function workersAiProvider(
  model: string,
  run: (model: string, input: Record<string, unknown>) => Promise<unknown>,
): ModelProvider {
  return {
    name: 'workers-ai',
    mode: 'live',
    async complete(messages, tools, signal) {
      signal.throwIfAborted();
      const toolNames = new Map(
        messages.flatMap((message) =>
          message.role === 'assistant'
            ? (message.tool_calls ?? []).map((call) => [call.id, call.function.name] as const)
            : [],
        ),
      );
      const history = messages.map((message) => {
        if (message.role === 'tool') return { ...message, name: toolNames.get(message.tool_call_id) };
        if (message.role === 'assistant') return { ...message, content: message.content ?? '' };
        return message;
      });
      let onAbort: () => void = () => undefined;
      const deadline = new Promise<never>((_, reject) => {
        onAbort = () => reject(signal.reason);
        signal.addEventListener('abort', onAbort, { once: true });
      });
      try {
        const data = await Promise.race([
          run(model, { messages: history, tools, max_tokens: maxOutputTokens, temperature: 0 }),
          deadline,
        ]);
        const standard = completionSchema.safeParse(data);
        if (standard.success) return standardCompletion(standard.data);
        const result = bindingSchema.safeParse(data);
        if (!result.success || (result.data.response == null && result.data.tool_calls == null)) {
          throw new DomainError('The AI provider returned an unsupported response.', 503);
        }
        const calls = (result.data.tool_calls ?? []).flatMap((call) => {
          if ('function' in call)
            return [{ id: call.id, name: call.function.name, args: call.function.arguments }];
          const args = typeof call.arguments === 'string' ? call.arguments : JSON.stringify(call.arguments);
          return args.length <= 4000 ? [{ id: crypto.randomUUID(), name: call.name, args }] : [];
        });
        return { calls, usage: tokenUsage(result.data.usage) };
      } finally {
        signal.removeEventListener('abort', onAbort);
      }
    },
  };
}

function standardCompletion(data: z.infer<typeof completionSchema>): Completion {
  return {
    calls: (data.choices[0].message.tool_calls ?? []).map((call) => ({
      id: call.id,
      name: call.function.name,
      args: call.function.arguments,
    })),
    usage: tokenUsage(data.usage),
  };
}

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
      return standardCompletion(result.data);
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
  if (mode === 'workers-ai' && env.AI && env.AI_MODEL) {
    const ai = env.AI;
    return workersAiProvider(env.AI_MODEL, (model, input) => ai.run(model, input));
  }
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
