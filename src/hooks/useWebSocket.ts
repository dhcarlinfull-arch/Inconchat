import { useCallback, useEffect, useRef, useState } from 'react';
import { getApiBaseUrl, getMemoryAuthToken } from '../lib/api.ts';

export interface WsEnvelope {
  type: string;
  payload: Record<string, unknown>;
}

export function useWebSocket(
  enabled: boolean,
  onEvent: (event: WsEnvelope) => void
) {
  const wsRef = useRef<WebSocket | null>(null);
  const onEventRef = useRef(onEvent);
  onEventRef.current = onEvent;

  const [connected, setConnected] = useState(false);

  useEffect(() => {
    if (!enabled) {
      wsRef.current?.close();
      wsRef.current = null;
      setConnected(false);
      return;
    }

    let cancelled = false;
    let reconnectTimer: number | null = null;
    let pingTimer: number | null = null;
    let pongTimer: number | null = null;
    let attempt = 0;

    const clearHeartbeatTimers = () => {
      if (pingTimer) {
        window.clearInterval(pingTimer);
        pingTimer = null;
      }
      if (pongTimer) {
        window.clearTimeout(pongTimer);
        pongTimer = null;
      }
    };

    const connect = () => {
      if (cancelled) return;
      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const token = getMemoryAuthToken();
      const qs = token ? `?token=${encodeURIComponent(token)}` : '';
      const apiBase = getApiBaseUrl();
      const wsUrl = apiBase
        ? `${apiBase.replace(/^http/i, 'ws')}/ws${qs}`
        : `${protocol}//${window.location.host}/ws${qs}`;
      const ws = new WebSocket(wsUrl);
      wsRef.current = ws;

      ws.onopen = () => {
        attempt = 0;
        setConnected(true);
        pingTimer = window.setInterval(() => {
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: 'ping' }));
            if (pongTimer) window.clearTimeout(pongTimer);
            pongTimer = window.setTimeout(() => {
              if (ws.readyState === WebSocket.OPEN) {
                ws.close();
              }
            }, 8_000);
          }
        }, 25_000);
      };

      ws.onmessage = (evt) => {
        if (pongTimer) {
          window.clearTimeout(pongTimer);
          pongTimer = null;
        }
        try {
          const parsed = JSON.parse(evt.data) as WsEnvelope;
          onEventRef.current(parsed);
        } catch {
          // ignore malformed messages
        }
      };

      ws.onerror = () => {
        if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
          ws.close();
        }
      };

      ws.onclose = () => {
        setConnected(false);
        clearHeartbeatTimers();
        if (!cancelled) {
          const delay = Math.min(8000, 800 * Math.pow(1.6, attempt));
          attempt += 1;
          reconnectTimer = window.setTimeout(connect, delay);
        }
      };
    };

    connect();

    const handleOnline = () => {
      if (cancelled) return;
      const ws = wsRef.current;
      if (!ws || ws.readyState === WebSocket.CLOSED || ws.readyState === WebSocket.CLOSING) {
        if (reconnectTimer) {
          window.clearTimeout(reconnectTimer);
          reconnectTimer = null;
        }
        attempt = 0;
        connect();
      }
    };
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        handleOnline();
      }
    };
    window.addEventListener('online', handleOnline);
    document.addEventListener('visibilitychange', handleVisibility);

    return () => {
      cancelled = true;
      window.removeEventListener('online', handleOnline);
      document.removeEventListener('visibilitychange', handleVisibility);
      if (reconnectTimer) window.clearTimeout(reconnectTimer);
      clearHeartbeatTimers();
      wsRef.current?.close();
      wsRef.current = null;
    };
  }, [enabled]);

  const sendFrame = useCallback((type: string, payload: Record<string, unknown> = {}) => {
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type, payload }));
      return true;
    }
    return false;
  }, []);

  return { connected, sendFrame };
}
