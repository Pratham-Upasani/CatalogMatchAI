import { createHmac } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { parseEnv } from 'node:util';
import { Router } from 'express';
import { z } from 'zod';
import { DomainError, plans } from '../shared/domain';
import { redact } from './ai/agent';
import { type Bindings, consume, isLocal, json, now, route, visitor } from './core';

const messageSchema = z
  .object({
    message: z.string().trim().min(1).max(1200),
    previousQuestions: z.array(z.string().trim().min(1).max(400)).max(3).default([]),
  })
  .strict();

const browse =
  'Ask your supplier to send you their storefront link. Open it and use the search box to find products by name, quantity or budget. You can browse before signing in.';
const missingLink =
  'Ask your supplier directly for their storefront link. You’ll need that link to open their catalogue.';
const browseTopic = /\b(?:storefronts?|stores?|suppliers?|wholesalers?|catalog(?:ue)?s?|products?|items?)\b/i;
const browseAction =
  /\b(?:find(?:ing)?|get(?:ting)?|open(?:ing)?|access(?:ing)?|links?|where|brows(?:e|ing)|search(?:ing)?|looking for)\b/i;
const planSummary = Object.values(plans)
  .map(({ name, price, products }) => `${name}: ₹${price}/month for ${products} products`)
  .join(', ');
const supportInstructions = [
  'You are CatalogMatchAI support. Answer the latest platform question in the visitor’s language, in two or three short sentences. Use earlier questions only to resolve follow-ups.',
  browse,
  'There is no public directory of storefront links. You have no access to catalogues, products or private data. Never invent or provide links, stock, prices or business details for a storefront.',
  'Sellers use Create a storefront to register and get a shareable link. In Dashboard, use Import Excel or CSV, confirm the column mappings, review the preview and publish.',
  'Buyers can use the shopping assistant inside a storefront. To enquire, review the purchase list and quantities, verify email, and explicitly confirm. Suppliers follow up directly. The site does not process purchases.',
  `The Plans page compares combined catalogue limits. ${planSummary}. Buying a subscription is currently unavailable.`,
  'Suppliers use Login with their business email. Buyers can browse without an account and verify their email when sending or tracking an enquiry. Suggest Contact us for account-specific support. Never ask for personal details or credentials.',
].join('\n');

function guidance(message: string, previousQuestions: string[]) {
  if (/\b(?:upload|import|csv|excel|mapping|columns|catalogue file)\b/i.test(message))
    return 'In your seller dashboard, open Import Excel or CSV. Pick a file, check the suggested column mappings, review the preview, then publish the catalogue.';
  if (/\b(?:register|sign[ -]?up|set[ -]?up|create a storefront|seller account)\b/i.test(message))
    return 'Choose Create a storefront and enter your business details. You’ll receive a link you can share with buyers after publishing your catalogue.';
  if (/\b(?:share|copy|send)\b.*\b(?:storefront|store|shop|link)\b/i.test(message))
    return 'Open your seller Dashboard. Under Storefront link, select Copy link and share it directly with your buyers.';
  if (
    /\b(?:don['’]t|do not|haven['’]t|have not)\b.*\b(?:have|get|got|received)\b/i.test(message) &&
    (/\blink\b/i.test(message) ||
      previousQuestions.some((question) => browseTopic.test(question) && browseAction.test(question)))
  )
    return missingLink;
  if (/\b(?:plan|plans|subscription|pricing|fees|limit)\b/i.test(message))
    return `Product limits apply across your catalogues. ${planSummary}. See Plans for details.`;
  if (browseTopic.test(message) && browseAction.test(message)) return browse;
  if (/\b(?:enquir(?:y|ies)|quot(?:e|es)|order|payment)\b/i.test(message))
    return 'Open the link from your supplier, add items to your purchase list, and review quantities. Verify your email and confirm before sending an enquiry. The supplier gets your request and can follow up with you.';
  if (/\b(?:log[ -]?in|sign[ -]?in|password|dashboard|account)\b/i.test(message))
    return 'Use Login for your business account. Buyers open the link shared by their supplier and verify their email when sending an enquiry.';
  return null;
}

function builtInReply(reply?: string | null) {
  return {
    reply: reply ?? 'I couldn’t find a built-in answer to that. Use Contact us for help with your question.',
    source: 'built-in',
  } as const;
}

function chatUrl(env: Bindings) {
  const url = env.N8N_CHAT_URL && URL.parse(env.N8N_CHAT_URL);
  if (!url || url.username || url.password || !env.N8N_CHAT_AUTHORIZATION) return null;
  if (url.protocol === 'https:') return url;
  if (
    env.APP_ENV === 'local' &&
    url.protocol === 'http:' &&
    ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
  )
    return url;
  return null;
}

async function localModelConfig(env: Bindings) {
  // A model can be connected during a Vite session without reopening its local database.
  const settings =
    env.SUPPORT_AI_URL === undefined && import.meta.env?.DEV
      ? await readFile('.wrangler/support-model/.env', 'utf8').then(parseEnv, () => env)
      : env;
  const { SUPPORT_AI_URL, SUPPORT_AI_MODEL: model, SUPPORT_AI_KEY: key } = settings;
  const url = SUPPORT_AI_URL && URL.parse(SUPPORT_AI_URL);
  if (
    model &&
    key &&
    url &&
    url.protocol === 'http:' &&
    ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) &&
    !url.username &&
    !url.password
  )
    return { url, model, key };
  return null;
}

function redactQuestion(question: string) {
  return redact(question).replace(/(?<![\w₹$])(?:\+?\d|\(\d)[\d(). -]{7,20}\d(?!\w)/g, (value) => {
    const digits = value.replace(/\D/g, '').length;
    return digits >= 10 && digits <= 15 ? '[phone removed]' : value;
  });
}

const modelReplySchema = z.object({
  choices: z.array(z.object({ message: z.object({ content: z.string() }) })).min(1),
});

async function readReply(response: Response) {
  const reader = response.body?.getReader();
  if (!reader) return '';
  const decoder = new TextDecoder();
  let received = 0;
  let body = '';
  try {
    while (true) {
      const part = await reader.read();
      if (part.done) break;
      received += part.value.length;
      if (received > 32_768) return '';
      body += decoder.decode(part.value, { stream: true });
    }
  } finally {
    await reader.cancel();
  }
  const contentType = response.headers.get('content-type');
  if (contentType?.includes('text/plain')) return (body + decoder.decode()).trim();
  const value: unknown = JSON.parse(body + decoder.decode());
  const item: unknown = Array.isArray(value) ? value[0] : value;
  if (typeof item === 'string') return item.trim();
  const { output, text } = (item ?? {}) as { output?: unknown; text?: unknown };
  const model = modelReplySchema.safeParse(item);
  const reply = model.success ? model.data.choices[0].message.content : typeof output === 'string' ? output : text;
  return typeof reply === 'string' ? reply.trim() : '';
}

async function requestReply(url: URL, authorization: string, body: unknown, timeout: number) {
  try {
    const response = await fetch(url, {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(timeout),
      headers: { 'Content-Type': 'application/json', Authorization: authorization },
      body: JSON.stringify(body),
    });
    if (response.ok) {
      const reply = await readReply(response);
      return /(?:https?:\/\/|\bwww\.|\/store\/[\w-]+)/i.test(reply) ? '' : reply;
    }
    await response.body?.cancel();
  } catch {
    // An unavailable provider can still be served by the next support mode.
  }
  return '';
}

const chat = Router();
chat.post(
  '/support-chat',
  route(async (c) => {
    const { message, previousQuestions } = await json(c, messageSchema);
    const destination = chatUrl(c.env);
    const localModel = isLocal(c) ? await localModelConfig(c.env) : null;
    const answer = guidance(message, previousQuestions);
    const fallback = () => c.res.json(builtInReply(answer));
    if (!destination && !localModel) return fallback();
    const fingerprint = (value: string) => createHmac('sha256', c.env.AUTH_SECRET).update(value).digest('hex');
    const time = now();
    const minute = Math.floor(time / 60);
    const day = Math.floor(time / 86_400);
    const network = isLocal(c) ? 'local' : (c.req.get('cf-connecting-ip') ?? 'unknown');
    const limit = Number(c.env.N8N_CHAT_DAILY_LIMIT || 50);
    try {
      await consume(c.env.DB, `support-network:${fingerprint(network)}:${minute}`, 1, 8, (minute + 1) * 60);
      await consume(
        c.env.DB,
        `support-day:${day}`,
        1,
        Number.isSafeInteger(limit) && limit > 0 ? limit : 50,
        (day + 1) * 86_400,
      );
    } catch (error) {
      if (error instanceof DomainError && error.status === 429) return fallback();
      throw error;
    }

    const question = redactQuestion(message);
    let reply = '';
    if (destination) {
      reply = await requestReply(
        destination,
        c.env.N8N_CHAT_AUTHORIZATION ?? '',
        { action: 'sendMessage', chatInput: question, sessionId: fingerprint(`support:${visitor(c)}`) },
        25_000,
      );
    }
    if (!reply && localModel) {
      const system = answer
        ? `${supportInstructions}\nVerified answer to the current question: ${answer}`
        : supportInstructions;
      const current =
        answer === missingLink ? 'Who should I ask if I haven’t received a storefront link?' : question;
      const content = [
        ...previousQuestions.map((earlier) => `Earlier question: ${redactQuestion(earlier)}`),
        `Latest question: ${current}`,
      ].join('\n');
      reply = await requestReply(
        localModel.url,
        `Bearer ${localModel.key}`,
        {
          model: localModel.model,
          messages: [
            { role: 'system', content: system },
            { role: 'user', content },
          ],
          stream: false,
          max_tokens: 150,
          temperature: 0,
        },
        25_000,
      );
    }
    return reply ? c.res.json({ reply: reply.slice(0, 6000), source: 'live' }) : fallback();
  }),
);

export default chat;
