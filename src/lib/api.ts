import type {
  BacktestReport,
  BacktestRequest,
  BacktestScenarioInfo,
  BacktestSweepResult,
  ConfigPatch,
  DeliveryStatus,
  EngineState,
  IngestResult,
  KeysPatch,
  NarrativeIngestRequest,
  SourceKind,
} from '../../shared/types';

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, {
    ...init,
    headers: { 'content-type': 'application/json', ...(init?.headers ?? {}) },
  });
  const data = (await res.json().catch(() => null)) as (T & { error?: string }) | null;
  if (!res.ok) throw new Error(data?.error ?? `Request failed (HTTP ${res.status})`);
  return data as T;
}

export interface StateResponse {
  ok: boolean;
  state: EngineState;
}

export interface TestAlertResponse {
  ok: boolean;
  delivery: DeliveryStatus;
  error?: string;
}

export interface BacktestRunResponse {
  ok: boolean;
  report: BacktestReport;
  error?: string;
}

export interface BacktestSweepResponse {
  ok: boolean;
  sweep: BacktestSweepResult;
  error?: string;
}

export interface BacktestScenariosResponse {
  ok: boolean;
  scenarios: BacktestScenarioInfo[];
}

export const api = {
  getState: () => request<EngineState>('/api/state'),
  startEngine: () => request<StateResponse>('/api/engine/start', { method: 'POST' }),
  stopEngine: () => request<StateResponse>('/api/engine/stop', { method: 'POST' }),
  patchConfig: (patch: ConfigPatch) =>
    request<StateResponse>('/api/config', { method: 'PATCH', body: JSON.stringify(patch) }),
  saveKeys: (keys: KeysPatch) => request<StateResponse>('/api/keys', { method: 'POST', body: JSON.stringify(keys) }),
  testAlert: () => request<TestAlertResponse>('/api/alerts/test', { method: 'POST' }),
  ingest: (body: NarrativeIngestRequest) =>
    request<IngestResult>('/api/narratives/ingest', { method: 'POST', body: JSON.stringify(body) }),
  closePosition: (id: string) =>
    request<{ ok: boolean; state?: EngineState; error?: string }>(`/api/positions/${encodeURIComponent(id)}/close`, {
      method: 'POST',
    }),
  getBacktestScenarios: () => request<BacktestScenariosResponse>('/api/backtest/scenarios'),
  runBacktest: (body: BacktestRequest) =>
    request<BacktestRunResponse>('/api/backtest/run', { method: 'POST', body: JSON.stringify(body) }),
  sweepBacktest: (body: BacktestRequest) =>
    request<BacktestSweepResponse>('/api/backtest/sweep', { method: 'POST', body: JSON.stringify(body) }),
};

export function defaultSourceName(source: SourceKind): string {
  switch (source) {
    case 'x':
      return 'X / manual post';
    case 'news':
      return 'News / manual headline';
    case 'telegram':
      return 'TG / manual call';
    default:
      return 'Webhook / manual';
  }
}
