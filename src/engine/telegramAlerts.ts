import type { DeliveryStatus, Position, TokenCandidate } from '../../shared/types.js';
import { STRATEGY_LABELS } from '../../shared/types.js';

export interface InsiderBadge {
  label: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';
  emoji: string;
}

export function insiderBadge(risk: number): InsiderBadge {
  if (risk >= 70) return { label: 'CRITICAL', emoji: '🔴' };
  if (risk >= 45) return { label: 'HIGH', emoji: '🟠' };
  if (risk >= 25) return { label: 'MEDIUM', emoji: '🟡' };
  return { label: 'LOW', emoji: '🟢' };
}

export function formatUsd(value: number): string {
  if (value >= 1_000_000) return `$${(value / 1_000_000).toFixed(2)}M`;
  if (value >= 1_000) return `$${(value / 1_000).toFixed(1)}K`;
  return `$${value.toFixed(2)}`;
}

export function formatPrice(value: number): string {
  if (value >= 1) return `$${value.toFixed(3)}`;
  if (value >= 0.01) return `$${value.toFixed(4)}`;
  if (value >= 0.0001) return `$${value.toFixed(6)}`;
  return `$${value.toExponential(3)}`;
}

export function tokenLinks(mint: string, chain = 'solana') {
  const c = chain.toLowerCase();
  return {
    dexscreener: `https://dexscreener.com/${c === 'eth' ? 'ethereum' : c}/${mint}`,
    photon: `https://photon-sol.tinyastro.io/en/lookup?address=${mint}`,
    bullx: `https://bullx.io/terminal?chainId=1399811149&address=${mint}`,
    solscan: `https://solscan.io/token/${mint}`,
  };
}

export interface TelegramInlineButton {
  text: string;
  url?: string;
  callback_data?: string;
}

export interface TelegramKeyboard {
  inline_keyboard: TelegramInlineButton[][];
}

/**
 * Inline keyboard attached to every token alert:
 * DexScreener, Solscan Dev (dev wallet page when known), BullX, Photon, Ignore.
 */
export function alertKeyboard(mint: string, chain = 'solana', devAddress?: string): TelegramKeyboard {
  const links = tokenLinks(mint, chain);
  const devUrl = devAddress ? `https://solscan.io/account/${devAddress}` : links.solscan;
  return {
    inline_keyboard: [
      [
        { text: '📊 DexScreener', url: links.dexscreener },
        { text: '🔍 Solscan Dev', url: devUrl },
      ],
      [
        { text: '🐂 BullX', url: links.bullx },
        { text: '🟢 Photon', url: links.photon },
      ],
      [{ text: '🚫 Ignore', callback_data: `ignore:${mint.slice(0, 28)}` }],
    ],
  };
}

export function formatSnipeAlert(token: TokenCandidate, position: Position): string {
  const badge = insiderBadge(token.insiderRisk);
  const links = tokenLinks(token.mint, token.chain);
  const lines = [
    `🚨 HERMES SNIPER OS — PAPER SNIPE`,
    ``,
    `🪙 ${token.name} ($${token.symbol})`,
    `CA: ${token.mint}`,
    `Chain: ${token.chain} · Dex: ${token.dex}${token.simulated ? ' · simulated feed' : ''}`,
    `🧠 Narrative: ${token.narrativeName} · Match ${token.narrativeMatch}%`,
    `🛡 Dev Trust: ${token.dev.trustScore}/100 · Insider Risk: ${badge.emoji} ${badge.label} (${token.insiderRisk}/100)`,
    `💸 Funding Source: ${token.fundingTag}`,
    `⚡ Strategy: ${STRATEGY_LABELS[position.strategy]}`,
    `📌 Entry: ${formatPrice(position.entryPrice)} · Size ${formatUsd(position.amountUsd)} · TP ${(position.takeProfitPrice / position.entryPrice).toFixed(1)}x · Trail ${position.trailingStopPct}%`,
    `🛰 Route: ${position.rpcLabel} · slippage ${(position.slippageBps / 100).toFixed(2)}% · jitter +${position.jitterMs}ms`,
    ``,
    `📊 DexScreener: ${links.dexscreener}`,
    `🟢 Photon: ${links.photon}`,
    `🐂 BullX: ${links.bullx}`,
    `🔍 Solscan: ${links.solscan}`,
    ``,
    `Paper trade · not financial advice`,
  ];
  return lines.join('\n');
}

export function formatExitAlert(position: Position, pnlUsd: number, pnlPct: number, exitPrice: number, exitReason: string): string {
  const win = pnlUsd >= 0;
  const lines = [
    `${win ? '✅' : '🛑'} HERMES SNIPER OS — PAPER EXIT`,
    ``,
    `🪙 $${position.symbol} · ${STRATEGY_LABELS[position.strategy]}`,
    `CA: ${position.mint}`,
    `Exit: ${formatPrice(exitPrice)} (entry ${formatPrice(position.entryPrice)})`,
    `Reason: ${exitReason}`,
    `P&L: ${win ? '+' : ''}${pnlPct.toFixed(1)}% (${win ? '+' : '-'}${formatUsd(Math.abs(pnlUsd))}) on ${formatUsd(position.amountUsd)}`,
    ``,
    `📊 DexScreener: ${tokenLinks(position.mint).dexscreener}`,
  ];
  return lines.join('\n');
}

export interface TelegramSendResult {
  delivery: DeliveryStatus;
  error?: string;
  /** True when the 15-minute per-CA dedupe cache suppressed this alert. */
  deduped?: boolean;
}

/**
 * Send an alert through the Telegram Bot API.
 * Without a token + chat id the alert is recorded as "simulated" and never leaves the server.
 */
export async function sendTelegramMessage(
  token: string | undefined,
  chatId: string | undefined,
  text: string,
  opts: { keyboard?: TelegramKeyboard } = {},
): Promise<TelegramSendResult> {
  if (!token || !chatId) return { delivery: 'simulated' };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const body: Record<string, unknown> = { chat_id: chatId, text, disable_web_page_preview: true };
    if (opts.keyboard) body.reply_markup = opts.keyboard;
    const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    if (!res.ok) {
      const payload = (await res.json().catch(() => null)) as { description?: string } | null;
      return { delivery: 'failed', error: payload?.description ?? `Telegram HTTP ${res.status}` };
    }
    return { delivery: 'sent' };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'network error';
    return { delivery: 'failed', error: msg.slice(0, 140) };
  } finally {
    clearTimeout(timer);
  }
}
