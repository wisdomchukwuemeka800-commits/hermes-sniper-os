import type { FundingKind, SourceKind, TokenStatus } from '../../shared/types';
import type { Tone } from '../components/ui';

export function insiderInfo(risk: number): { label: string; tone: Tone } {
  if (risk >= 70) return { label: 'CRITICAL', tone: 'danger' };
  if (risk >= 45) return { label: 'HIGH', tone: 'pink' };
  if (risk >= 25) return { label: 'MEDIUM', tone: 'amber' };
  return { label: 'LOW', tone: 'neon' };
}

export function trustTone(score: number): Tone {
  if (score >= 60) return 'neon';
  if (score >= 40) return 'amber';
  return 'danger';
}

export function fundingInfo(kind: FundingKind): { label: string; tone: Tone } {
  switch (kind) {
    case 'cex':
      return { label: 'CEX WITHDRAWAL', tone: 'aqua' };
    case 'mixer':
      return { label: 'MIXER ROUTE', tone: 'danger' };
    case 'insider-cluster':
      return { label: 'INSIDER CLUSTER', tone: 'danger' };
    case 'smart-money':
      return { label: 'SMART MONEY', tone: 'neon' };
    case 'fresh':
      return { label: 'FRESH WALLET', tone: 'amber' };
    default:
      return { label: 'UNKNOWN ORIGIN', tone: 'muted' };
  }
}

export function statusInfo(status: TokenStatus): { label: string; tone: Tone } {
  switch (status) {
    case 'new':
      return { label: 'NEW', tone: 'aqua' };
    case 'watching':
      return { label: 'WATCHING', tone: 'slate' };
    case 'sniped':
      return { label: 'SNIPED', tone: 'neon' };
    case 'skipped':
      return { label: 'FILTERED', tone: 'muted' };
    case 'rugged':
      return { label: 'RUGGED', tone: 'danger' };
    default:
      return { label: 'EXPIRED', tone: 'muted' };
  }
}

export function sentimentTone(score: number): Tone {
  if (score >= 68) return 'neon';
  if (score >= 48) return 'aqua';
  if (score >= 32) return 'amber';
  return 'danger';
}

export function sourceTone(source: SourceKind): Tone {
  switch (source) {
    case 'x':
      return 'slate';
    case 'news':
      return 'aqua';
    case 'telegram':
      return 'pink';
    default:
      return 'muted';
  }
}

export function sourceGlyph(source: SourceKind): string {
  switch (source) {
    case 'x':
      return '𝕏';
    case 'news':
      return 'NEWS';
    case 'telegram':
      return 'TG';
    default:
      return 'HOOK';
  }
}

export function dexScreenerUrl(chain: string, mint: string): string {
  const c = chain.toLowerCase();
  return `https://dexscreener.com/${c === 'eth' ? 'ethereum' : c}/${mint}`;
}
