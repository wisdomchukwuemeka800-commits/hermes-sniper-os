import { useCallback, useEffect, useRef, useState } from 'react';
import type { ConfigPatch, EngineState, IngestResult, KeysPatch, NarrativeIngestRequest } from '../../shared/types';
import { api, type TestAlertResponse } from '../lib/api';

export interface EngineActions {
  startEngine: () => Promise<void>;
  stopEngine: () => Promise<void>;
  updateConfig: (patch: ConfigPatch) => void;
  saveKeys: (keys: KeysPatch) => Promise<boolean>;
  sendTestAlert: () => Promise<TestAlertResponse | null>;
  ingestNarrative: (body: NarrativeIngestRequest) => Promise<IngestResult>;
  closePosition: (id: string) => Promise<void>;
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : 'Request failed';
}

export function useEngine() {
  const [state, setState] = useState<EngineState | null>(null);
  const [connected, setConnected] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  const connectedRef = useRef(false);
  const pendingRef = useRef<ConfigPatch>({});
  const debounceRef = useRef<number | null>(null);

  const applyState = useCallback((next: EngineState | undefined | null) => {
    if (next) setState(next);
  }, []);

  useEffect(() => {
    let disposed = false;
    let ws: WebSocket | null = null;
    let reconnectTimer: number | null = null;

    const scheduleReconnect = () => {
      if (disposed) return;
      if (reconnectTimer) window.clearTimeout(reconnectTimer);
      reconnectTimer = window.setTimeout(connect, 2500);
    };

    const connect = () => {
      if (disposed) return;
      const proto = window.location.protocol === 'https:' ? 'wss' : 'ws';
      try {
        ws = new WebSocket(`${proto}://${window.location.host}/ws`);
      } catch {
        connectedRef.current = false;
        setConnected(false);
        scheduleReconnect();
        return;
      }
      ws.onopen = () => {
        if (disposed) return;
        connectedRef.current = true;
        setConnected(true);
      };
      ws.onmessage = (event) => {
        try {
          const msg = JSON.parse(event.data) as { type?: string; data?: EngineState };
          if (msg?.type === 'state' && msg.data) applyState(msg.data);
        } catch {
          /* ignore malformed frame */
        }
      };
      ws.onclose = () => {
        if (disposed) return;
        connectedRef.current = false;
        setConnected(false);
        scheduleReconnect();
      };
      ws.onerror = () => {
        try {
          ws?.close();
        } catch {
          /* ignore */
        }
      };
    };

    // Polling fallback: only used while the WebSocket is not connected.
    const poll = async () => {
      if (connectedRef.current) return;
      try {
        const snapshot = await api.getState();
        if (!disposed) applyState(snapshot);
      } catch {
        /* server not ready yet — keep trying */
      }
    };

    connect();
    void poll();
    const pollTimer = window.setInterval(() => {
      if (document.visibilityState === 'visible') void poll();
    }, 3500);

    return () => {
      disposed = true;
      if (reconnectTimer) window.clearTimeout(reconnectTimer);
      window.clearInterval(pollTimer);
      if (ws) {
        ws.onopen = null;
        ws.onmessage = null;
        ws.onclose = null;
        ws.onerror = null;
        ws.close();
      }
    };
  }, [applyState]);

  const startEngine = useCallback(async () => {
    setActionError(null);
    try {
      applyState((await api.startEngine()).state);
    } catch (err) {
      setActionError(errorMessage(err));
    }
  }, [applyState]);

  const stopEngine = useCallback(async () => {
    setActionError(null);
    try {
      applyState((await api.stopEngine()).state);
    } catch (err) {
      setActionError(errorMessage(err));
    }
  }, [applyState]);

  const updateConfig = useCallback(
    (patch: ConfigPatch) => {
      const prev = pendingRef.current;
      pendingRef.current = {
        ...prev,
        ...patch,
        strategies: { ...(prev.strategies ?? {}), ...(patch.strategies ?? {}) },
      };
      if (debounceRef.current) window.clearTimeout(debounceRef.current);
      debounceRef.current = window.setTimeout(() => {
        const payload = pendingRef.current;
        pendingRef.current = {};
        debounceRef.current = null;
        api
          .patchConfig(payload)
          .then((res) => applyState(res.state))
          .catch((err) => setActionError(errorMessage(err)));
      }, 140);
    },
    [applyState],
  );

  const saveKeys = useCallback(
    async (keys: KeysPatch): Promise<boolean> => {
      setActionError(null);
      try {
        applyState((await api.saveKeys(keys)).state);
        return true;
      } catch (err) {
        setActionError(errorMessage(err));
        return false;
      }
    },
    [applyState],
  );

  const sendTestAlert = useCallback(async (): Promise<TestAlertResponse | null> => {
    setActionError(null);
    try {
      return await api.testAlert();
    } catch (err) {
      setActionError(errorMessage(err));
      return null;
    }
  }, []);

  const ingestNarrative = useCallback(async (body: NarrativeIngestRequest): Promise<IngestResult> => {
    return api.ingest(body);
  }, []);

  const closePosition = useCallback(
    async (id: string) => {
      setActionError(null);
      try {
        const res = await api.closePosition(id);
        applyState(res.state);
      } catch (err) {
        setActionError(errorMessage(err));
      }
    },
    [applyState],
  );

  const actions: EngineActions = {
    startEngine,
    stopEngine,
    updateConfig,
    saveKeys,
    sendTestAlert,
    ingestNarrative,
    closePosition,
  };

  return { state, connected, actionError, setActionError, actions };
}
