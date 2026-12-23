import OpenAI from 'openai';
import type { Narrative, SourceKind } from '../../shared/types.js';
import { envString } from './config.js';
import { deterministicAnalyze, type NarrativeAnalysis, type NarrativeInput } from './aiBrain.js';
import { clamp } from './rng.js';

// ── AI provider ──────────────────────────────────────────────────────
// Any OpenAI-compatible endpoint works: OpenRouter (default), Groq, Cerebras,
// Gemini's OpenAI-compatible API, OpenAI, or a local server.
export const DEFAULT_AI_BASE_URL = 'https://openrouter.ai/api/v1';
// OpenRouter's auto-router picks a current model. Free OpenRouter models rotate,
// so pick any current ":free" model from https://openrouter.ai/models?max_price=0
// and set it in AI_MODEL if you want a fixed free model.
export const DEFAULT_AI_MODEL = 'openrouter/auto';

export interface AIProviderConfig {
  baseUrl: string;
  model: string;
  apiKey?: string;
}

function cleanBaseUrl(raw: string | undefined): string {
  if (!raw) return DEFAULT_AI_BASE_URL;
  try {
    const url = new URL(raw.trim());
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return DEFAULT_AI_BASE_URL;
    return raw.trim().replace(/\/+$/, '');
  } catch {
    return DEFAULT_AI_BASE_URL;
  }
}

export function loadAIProviderFromEnv(): AIProviderConfig {
  return {
    baseUrl: cleanBaseUrl(envString('AI_BASE_URL')),
    model: envString('AI_MODEL') ?? DEFAULT_AI_MODEL,
    apiKey: envString('AI_API_KEY'),
  };
}

const SYSTEM_PROMPT = `You are HERMES, a Solana memecoin narrative extraction engine.
Analyse the social / news item and return ONLY a JSON object with this exact shape:
{"narrativeName": string (2-4 words, e.g. "AI Agents", "Political Memes"), "summary": string (max 160 chars), "keywords": string[] (3-6 short lowercase keywords), "tickers": string[] (up to 4 uppercase ticker symbols WITHOUT $, only tickers explicitly present in the text), "sentiment": number (0-100)}
Rules:
- Never invent tickers that are not in the text.
- sentiment measures memecoin speculation hype: 0 = panic / rug pull, 50 = neutral, 100 = euphoric hype.
- summary is a tight trader-facing takeaway. No financial advice language.`;

function sanitizeAIJson(raw: string, fallback: NarrativeAnalysis, model: string): NarrativeAnalysis {
  const cleaned = raw.replace(/^```(?:json)?/i, '').replace(/```$/i, '').trim();
  const parsed = JSON.parse(cleaned) as Record<string, unknown>;
  const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');
  const arr = (v: unknown): string[] =>
    Array.isArray(v)
      ? v
          .filter((x): x is string => typeof x === 'string')
          .map((x) => x.trim())
          .filter(Boolean)
      : [];

  const aiTickers = arr(parsed.tickers).map((t) => t.replace(/^\$/, '').toUpperCase()).slice(0, 4);
  // Only keep tickers that the deterministic parser also saw in the raw text.
  const tickers = aiTickers.filter((t) => fallback.tickers.includes(t));
  const keywords = Array.from(new Set([...arr(parsed.keywords).map((k) => k.toLowerCase()), ...fallback.keywords])).slice(0, 6);
  const sentimentRaw = typeof parsed.sentiment === 'number' ? parsed.sentiment : Number(parsed.sentiment);
  const sentiment = Number.isFinite(sentimentRaw) ? Math.max(0, Math.min(100, Math.round(sentimentRaw))) : fallback.sentiment;
  const narrativeName = str(parsed.narrativeName).slice(0, 40) || fallback.narrativeName;
  const summary = (str(parsed.summary) || fallback.summary).slice(0, 180);
  return {
    narrativeName,
    summary,
    keywords: keywords.length ? keywords : fallback.keywords,
    tickers: tickers.length ? tickers : fallback.tickers,
    sentiment,
    model,
    simulated: false,
  };
}

/**
 * Analyse a raw social/news item through an OpenAI-compatible chat API.
 * Falls back to the deterministic extractor when no key is set or the call fails.
 */
export async function analyzeNarrative(
  input: NarrativeInput,
  opts: { apiKey?: string; model?: string; baseUrl?: string } = {},
): Promise<NarrativeAnalysis> {
  const fallback = deterministicAnalyze(input);
  if (!opts.apiKey) return fallback;

  const model = opts.model ?? DEFAULT_AI_MODEL;
  try {
    const client = new OpenAI({
      apiKey: opts.apiKey,
      baseURL: opts.baseUrl ?? DEFAULT_AI_BASE_URL,
      timeout: 12_000,
      maxRetries: 0,
    });
    const completion = await client.chat.completions.create({
      model,
      temperature: 0.2,
      max_tokens: 350,
      response_format: { type: 'json_object' },
      messages: [
        { role: 'system', content: SYSTEM_PROMPT },
        {
          role: 'user',
          content: JSON.stringify({
            source: input.source,
            sourceName: input.sourceName,
            text: input.headline,
            body: input.body ?? '',
          }),
        },
      ],
    });
    const content = completion.choices[0]?.message?.content ?? '';
    return sanitizeAIJson(content, fallback, model);
  } catch (err) {
    const reason = err instanceof Error ? err.message.slice(0, 120) : 'unknown error';
    return { ...fallback, fallbackReason: reason };
  }
}

export interface RawFeedItem {
  title: string;
  summary?: string;
  link?: string;
  publishedAt?: number;
}

export interface DexTokenMatch {
  name: string;
  symbol: string;
  mint: string;
  chain: string;
  dex: string;
  pairUrl: string;
  priceUsd: number;
  launchPriceUsd: number;
  marketCapUsd: number;
  liquidityUsd: number;
  volumeUsd: number;
  priceChangePct: number;
}

const DEX_SEARCH_URL = 'https://api.dexscreener.com/latest/dex/search';

const ENTITY_MAP: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  '#39': "'",
  '#8217': "'",
  '#8216': "'",
  '#8220': '"',
  '#8221': '"',
  '#8211': '–',
  '#8212': '—',
};

export function decodeEntities(input: string): string {
  return input.replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (match, code: string) => {
    const key = code.toLowerCase();
    if (ENTITY_MAP[key]) return ENTITY_MAP[key];
    if (key.startsWith('#x')) {
      const cp = parseInt(key.slice(2), 16);
      return Number.isFinite(cp) ? String.fromCodePoint(cp) : match;
    }
    if (key.startsWith('#')) {
      const cp = parseInt(key.slice(1), 10);
      return Number.isFinite(cp) ? String.fromCodePoint(cp) : match;
    }
    return match;
  });
}

export function stripHtml(input: string): string {
  return decodeEntities(
    input
      .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<[^>]+>/g, ' '),
  )
    .replace(/\s+/g, ' ')
    .trim();
}

function tagText(block: string, tag: string): string | undefined {
  const re = new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tag}>`, 'i');
  const m = block.match(re);
  if (!m) return undefined;
  const text = stripHtml(m[1]);
  return text || undefined;
}

function atomLink(block: string): string | undefined {
  const m = block.match(/<link[^>]*href=["']([^"']+)["'][^>]*\/?>/i);
  return m ? decodeEntities(m[1]) : undefined;
}

/** Minimal dependency-free RSS 2.0 / Atom parser. */
export function parseFeedXml(xml: string): RawFeedItem[] {
  const items: RawFeedItem[] = [];
  const blocks = xml.match(/<(item|entry)(?:\s[^>]*)?>[\s\S]*?<\/\1>/gi) ?? [];
  for (const block of blocks.slice(0, 25)) {
    const title = tagText(block, 'title');
    if (!title) continue;
    const link = tagText(block, 'link') ?? atomLink(block) ?? tagText(block, 'guid');
    const description = tagText(block, 'description') ?? tagText(block, 'summary') ?? tagText(block, 'content');
    const dateRaw = tagText(block, 'pubDate') ?? tagText(block, 'updated') ?? tagText(block, 'published');
    const publishedAt = dateRaw ? Date.parse(dateRaw) : NaN;
    items.push({
      title: title.slice(0, 240),
      summary: description ? description.slice(0, 400) : undefined,
      link: link && /^https?:\/\//i.test(link) ? link : undefined,
      publishedAt: Number.isFinite(publishedAt) ? publishedAt : undefined,
    });
  }
  return items;
}

/** Fetch and parse one RSS/Atom feed. Throws on network / HTTP errors. */
export async function fetchRssFeed(url: string, timeoutMs = 8000): Promise<RawFeedItem[]> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: {
        'user-agent': 'HermesSniperOS/1.0 (+research feed reader)',
        accept: 'application/rss+xml, application/atom+xml, application/xml, text/xml, */*',
      },
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const xml = await res.text();
    return parseFeedXml(xml);
  } finally {
    clearTimeout(timer);
  }
}

export interface NormalizedTweet {
  id: string;
  author: string;
  text: string;
  createdAt?: number;
  url?: string;
}

/** Validate one scraped tweet: { id, author, text, timestamp, url }. */
export function normalizeTweet(raw: unknown): NormalizedTweet | null {
  if (!raw || typeof raw !== 'object') return null;
  const p = raw as Record<string, unknown>;
  const id =
    typeof p.id === 'string' ? p.id.trim() : typeof p.id === 'number' && Number.isFinite(p.id) ? String(p.id) : '';
  const text = typeof p.text === 'string' ? p.text.trim().slice(0, 900) : '';
  if (!id || !text) return null;

  const rawAuthor = typeof p.author === 'string' ? p.author.trim() : '';
  const author = (rawAuthor.replace(/^@+/, '') || 'unknown').slice(0, 40);
  const rawUrl = typeof p.url === 'string' ? p.url.trim() : '';
  const url = /^https?:\/\//i.test(rawUrl) ? rawUrl.slice(0, 300) : undefined;

  let createdAt: number | undefined;
  if (typeof p.timestamp === 'number' && Number.isFinite(p.timestamp)) {
    createdAt = p.timestamp < 1e12 ? p.timestamp * 1000 : p.timestamp;
  } else if (typeof p.timestamp === 'string') {
    const parsed = Date.parse(p.timestamp);
    if (Number.isFinite(parsed)) createdAt = parsed;
  }
  return { id: id.slice(0, 64), author, text, createdAt, url };
}

export interface NormalizedWebhook {
  text: string;
  source: SourceKind;
  sourceName: string;
  url?: string;
}

function normalizeSource(raw: unknown, sourceName: string): SourceKind {
  const r = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
  if (r === 'x' || r === 'twitter') return 'x';
  if (r === 'news' || r === 'rss') return 'news';
  if (r === 'telegram' || r === 'tg') return 'telegram';
  if (r === 'webhook') return 'webhook';
  const s = `${r} ${sourceName}`.toLowerCase();
  if (s.includes('telegram') || s.includes(' tg') || s.startsWith('tg') || s.includes('@')) return 'telegram';
  if (s.includes('twitter') || s.includes('x.com') || s.includes(' x ') || s.startsWith('x /')) return 'x';
  if (s.includes('news') || s.includes('rss') || s.includes('block') || s.includes('coindesk') || s.includes('cointelegraph')) return 'news';
  return 'webhook';
}

/**
 * Accepts a Telegram Bot API update, a generic channel webhook, or a plain
 * `{ text, source, sourceName, url }` payload and normalizes it.
 */
export function normalizeWebhookPayload(payload: unknown): NormalizedWebhook | null {
  if (!payload || typeof payload !== 'object') return null;
  const p = payload as Record<string, any>;

  // Telegram Bot API update → channel_post / message
  const tg = p.channel_post ?? p.message ?? p.edited_channel_post ?? p.edited_message;
  if (tg && typeof tg === 'object' && typeof tg.text === 'string') {
    const chat = tg.chat ?? {};
    const chatName: string = chat.title ?? (chat.username ? `@${chat.username}` : 'Telegram channel');
    return {
      text: String(tg.text).trim(),
      source: 'telegram',
      sourceName: `TG / ${chatName}`,
      url: typeof tg.link === 'string' ? tg.link : undefined,
    };
  }

  const text = [p.text, p.headline, p.title, p.body, p.content, p.message]
    .find((v): v is string => typeof v === 'string' && v.trim().length > 0);
  if (!text) return null;

  const sourceName =
    (typeof p.sourceName === 'string' && p.sourceName.trim()) ||
    (typeof p.channel === 'string' && p.channel.trim()) ||
    (typeof p.author === 'string' && p.author.trim()) ||
    'Webhook';
  const body = typeof p.body === 'string' && p.body !== text ? p.body : typeof p.summary === 'string' ? p.summary : undefined;
  return {
    text: [text.trim(), body?.trim()].filter(Boolean).join('\n').slice(0, 1200),
    source: normalizeSource(p.source, sourceName),
    sourceName,
    url: typeof p.url === 'string' && /^https?:\/\//i.test(p.url) ? p.url : undefined,
  };
}

function pairChain(chainId: unknown): string {
  const c = String(chainId ?? '').toLowerCase();
  if (c === 'ethereum') return 'eth';
  return c || 'solana';
}

function toNumber(value: unknown): number {
  const n = typeof value === 'string' ? Number(value) : value;
  return typeof n === 'number' && Number.isFinite(n) ? n : 0;
}

/**
 * Free DexScreener search (no API key). Matches a ticker / keyword against
 * live pairs and returns the most liquid candidates.
 */
export async function searchDexScreener(query: string, timeoutMs = 6000): Promise<DexTokenMatch[]> {
  const q = query.trim();
  if (!q) return [];
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(`${DEX_SEARCH_URL}?q=${encodeURIComponent(q)}`, {
      signal: controller.signal,
      headers: { accept: 'application/json', 'user-agent': 'HermesSniperOS/1.0' },
    });
    if (!res.ok) throw new Error(`DexScreener HTTP ${res.status}`);
    const data = (await res.json()) as { pairs?: unknown[] };
    const pairs = Array.isArray(data.pairs) ? (data.pairs as Record<string, any>[]) : [];

    const seen = new Set<string>();
    const matches: DexTokenMatch[] = [];
    for (const pair of pairs) {
      const base = pair.baseToken ?? {};
      const mint = typeof base.address === 'string' ? base.address : '';
      const symbol = typeof base.symbol === 'string' ? base.symbol.toUpperCase() : '';
      const name = typeof base.name === 'string' ? base.name : symbol;
      const priceUsd = toNumber(pair.priceUsd);
      if (!mint || !symbol || priceUsd <= 0 || seen.has(mint)) continue;
      // Keep Solana first-class; other chains are allowed too.
      const chainId = String(pair.chainId ?? '');
      if (!chainId) continue;
      seen.add(mint);
      const changePct = toNumber(pair.priceChange?.h24);
      const liquidityUsd = toNumber(pair.liquidity?.usd);
      const marketCapUsd = toNumber(pair.marketCap) || toNumber(pair.fdv) || 0;
      if (liquidityUsd <= 0) continue;
      matches.push({
        name,
        symbol,
        mint,
        chain: pairChain(chainId),
        dex: typeof pair.dexId === 'string' ? pair.dexId : 'dex',
        pairUrl: typeof pair.url === 'string' ? pair.url : `https://dexscreener.com/${chainId}/${mint}`,
        priceUsd,
        launchPriceUsd: changePct > -99 ? priceUsd / (1 + changePct / 100) : priceUsd,
        marketCapUsd,
        liquidityUsd,
        volumeUsd: toNumber(pair.volume?.h24),
        priceChangePct: changePct,
      });
    }
    // Prefer Solana pairs, then the deepest liquidity.
    matches.sort((a, b) => {
      const sa = a.chain === 'solana' ? 1 : 0;
      const sb = b.chain === 'solana' ? 1 : 0;
      if (sa !== sb) return sb - sa;
      return b.liquidityUsd - a.liquidityUsd;
    });
    return matches.slice(0, 4);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Deterministic score (0-100) that says how strongly a narrative matches a token.
 * Used for both automatic matching and the "Social match" risk gate.
 */
export function scoreNarrativeMatch(
  narrative: Pick<Narrative, 'headline' | 'tickers' | 'keywords' | 'narrativeName' | 'sentiment'>,
  token: { symbol: string; name: string; narrativeName?: string },
): number {
  const sym = token.symbol.toUpperCase();
  const tickers = narrative.tickers.map((t) => t.toUpperCase());
  let score = 0;

  if (tickers.includes(sym)) score += 58;
  else if (tickers.some((t) => t.length >= 3 && sym.length >= 3 && (t.startsWith(sym) || sym.startsWith(t)))) score += 32;

  const nameLower = token.name.toLowerCase();
  const compactName = nameLower.replace(/\s+/g, '');
  if (compactName.includes(sym.toLowerCase())) score += 5;

  const headlineLower = narrative.headline.toLowerCase();
  if (headlineLower.includes(nameLower) && nameLower.length >= 4) score += 6;

  let kwHits = 0;
  for (const kw of narrative.keywords) {
    const k = kw.toLowerCase();
    if (k.length < 3) continue;
    if (nameLower.includes(k) || k.includes(nameLower)) kwHits += 1;
  }
  score += Math.min(12, Math.round(kwHits * 4));

  if (
    token.narrativeName &&
    token.narrativeName.toLowerCase() === narrative.narrativeName.toLowerCase()
  ) {
    score += 16;
  }

  score += Math.round((narrative.sentiment - 50) * 0.14); // −6 … +7

  return Math.round(clamp(score, 0, 100));
}
