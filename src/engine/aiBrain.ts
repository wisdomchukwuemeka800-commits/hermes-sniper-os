import type { SourceKind } from '../../shared/types.js';

export interface NarrativeInput {
  headline: string;
  body?: string;
  source: SourceKind;
  sourceName: string;
}

export interface NarrativeAnalysis {
  narrativeName: string;
  summary: string;
  keywords: string[];
  tickers: string[];
  /** 0 (panic / rug) … 100 (euphoric hype) */
  sentiment: number;
  model: string;
  simulated: boolean;
  fallbackReason?: string;
}

const TICKER_STOPWORDS = new Set([
  'THE', 'AND', 'FOR', 'WITH', 'THAT', 'THIS', 'FROM', 'JUST', 'NEW', 'NOW', 'ALL', 'ARE', 'NOT', 'BUT', 'HAS',
  'WAS', 'ITS', 'WHO', 'WHY', 'HOW', 'HOT', 'TOP', 'BIG', 'OUT', 'ONE', 'TWO', 'MAX', 'LOW', 'HIGH', 'RPC',
  'DEX', 'PAID', 'CTO', 'LP', 'TG', 'CT', 'AI', 'SOL', 'USD', 'URL', 'API', 'CEO', 'FAQ', 'ATH', 'MC',
  'BREAKING', 'ALPHA', 'CALL', 'CALLS', 'NOTE', 'MARKET', 'NEWS', 'UPDATE', 'ALERT', 'WHALE', 'SOURCE',
  'BUY', 'SELL', 'PUMP', 'MOON', 'LFG', 'ROI', 'PNL', 'KOL', 'FOMO', 'DYOR', 'NFA', 'WIF', 'GM', 'EV',
]);

const KEYWORDS_BANK = [
  'ai agents', 'cto', 'community takeover', 'listing', 'exchange listing', 'whale', 'insider', 'bundle',
  'pump.fun', 'rotate', 'rotation', 'volume', 'breakout', 'alpha', 'stealth', 'copycat', 'smart money',
  'lp burned', 'dev trust', 'depin', 'privacy', 'streamer', 'drama', 'cat', 'frog', 'pepe', 'dog', 'trump',
  'elon', 'solana', 'memecoin', 'meme', 'rally', 'surge', 'accumulation', 'parabolic', 'narrative',
];

const CATEGORY_RULES: Array<{ name: string; match: RegExp }> = [
  { name: 'DePIN + AI', match: /\bdepin\b|\bnode network\b|\binfra\b/i },
  { name: 'AI Agents', match: /\bai\b|\bagent\b|\bgpt\b|\bneural\b|\bneuro\b/i },
  { name: 'Exchange Listing', match: /\blist(ing|s)\b|\bbinance\b|\bcoinbase\b|\bupbit\b|\bokx\b|\bbybit\b|\bmexc\b/i },
  { name: 'Political Memes', match: /\btrump\b|\bbiden\b|\belection\b|\bpolitifi\b|\bpolitical\b/i },
  { name: 'Elon Meta', match: /\belon\b|\bmusk\b|\bmars\b/i },
  { name: 'Frog Season', match: /\bfrog\b|\bpepe\b|\bkek\b/i },
  { name: 'Dog Meta', match: /\bdog\b|\bdoge\b|\bwif\b|\bshib\b|\bbonk\b/i },
  { name: 'Cat Season', match: /\bcat\b|\bkitty\b|\bmeow\b/i },
  { name: 'CTO Revival', match: /\bcto\b|community takeover|revival/i },
  { name: 'Streamer Drama', match: /\bstreamer\b|\bkick\b|\btwitch\b|\bdrama\b/i },
  { name: 'Privacy Meta', match: /\bprivacy\b|\banon\b|\bmixer\b|\btornado\b/i },
];

const POSITIVE_WORDS = [
  'surge', 'surges', 'rally', 'rallies', 'breakout', 'bullish', 'ape', 'alpha', 'clean', 'green', 'pump',
  'moon', 'explode', 'explodes', 'accumulate', 'accumulates', 'accumulation', 'rotation', 'hottest',
  'confirmed', 'strong', 'smart money', 'parabolic', 'gains', 'leads', 'fresh', 'bids', 'bidding',
  'heating', 'mania', 'lifts', 'climbs', 'cleanest', 'rotating', 'back', 'watch',
];
const NEGATIVE_WORDS = [
  'rug', 'rugpull', 'scam', 'dump', 'dumps', 'hacked', 'exploit', 'bearish', 'high risk', 'risk',
  'warning', 'crash', 'plummets', 'drain', 'suspicious', 'cabal', 'unlocked', 'sell-off', 'panic',
  'avoid', 'dead', 'honeypot', 'mintable',
];

function countHits(haystack: string, words: string[]): number {
  let hits = 0;
  for (const w of words) {
    const re = new RegExp(`\\b${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'gi');
    const m = haystack.match(re);
    if (m) hits += Math.min(3, m.length);
  }
  return hits;
}

export function extractTickers(text: string): string[] {
  const tickers: string[] = [];
  const add = (raw: string) => {
    const t = raw.replace(/^\$/, '').toUpperCase();
    if (t.length < 2 || t.length > 10) return;
    if (TICKER_STOPWORDS.has(t)) return;
    if (!tickers.includes(t)) tickers.push(t);
  };
  const cashtag = text.match(/\$([A-Za-z][A-Za-z0-9]{1,9})\b/g);
  if (cashtag) cashtag.forEach(add);
  // Plain ALLCAPS words are a secondary signal when no cashtag exists.
  if (tickers.length === 0) {
    const caps = text.match(/\b[A-Z][A-Z0-9]{2,7}\b/g);
    if (caps) caps.forEach(add);
  }
  return tickers.slice(0, 5);
}

export function extractKeywords(text: string): string[] {
  const lower = text.toLowerCase();
  const found: string[] = [];
  for (const kw of KEYWORDS_BANK) {
    if (found.length >= 6) break;
    if (lower.includes(kw) && !found.some((f) => f.includes(kw) || kw.includes(f))) found.push(kw);
  }
  if (found.length < 3) {
    const words = lower.match(/[a-z]{5,}/g) ?? [];
    const freq = new Map<string, number>();
    for (const w of words) {
      if (['about', 'after', 'already', 'first', 'minutes', 'today', 'posted', 'watch', 'their', 'there', 'these', 'those', 'would', 'could', 'should', 'which', 'where', 'still', 'again', 'every', 'trades', 'traders'].includes(w)) continue;
      freq.set(w, (freq.get(w) ?? 0) + 1);
    }
    const extra = [...freq.entries()]
      .sort((a, b) => b[1] - a[1])
      .map(([w]) => w)
      .filter((w) => !found.includes(w));
    for (const w of extra) {
      if (found.length >= 5) break;
      found.push(w);
    }
  }
  return found.slice(0, 6);
}

export function detectNarrativeName(text: string): string {
  for (const rule of CATEGORY_RULES) {
    if (rule.match.test(text)) return rule.name;
  }
  return 'CT Momentum';
}

export function scoreSentiment(text: string, tickers: string[]): number {
  const pos = countHits(text, POSITIVE_WORDS);
  const neg = countHits(text, NEGATIVE_WORDS);
  let score = 56 + pos * 7 - neg * 11;
  if (tickers.length > 0) score += 4;
  if (/\b(rug|rugpull|rug\s*pull|scam|honeypot)\b/i.test(text)) score -= 18;
  return Math.max(6, Math.min(98, Math.round(score)));
}

/** Deterministic, dependency-free analysis used when no AI key is set or the AI call fails. */
export function deterministicAnalyze(input: NarrativeInput): NarrativeAnalysis {
  const text = `${input.headline}\n${input.body ?? ''}`.trim();
  const tickers = extractTickers(text);
  const keywords = extractKeywords(text);
  const narrativeName = detectNarrativeName(text);
  const sentiment = scoreSentiment(text, tickers);
  const summary =
    keywords.length > 0
      ? `${narrativeName} narrative · sentiment ${sentiment}/100 · focus: ${keywords.slice(0, 4).join(', ')}`
      : `${narrativeName} narrative · sentiment ${sentiment}/100`;
  return {
    narrativeName,
    summary: summary.slice(0, 180),
    keywords,
    tickers,
    sentiment,
    model: 'heuristic-fallback',
    simulated: true,
  };
}
