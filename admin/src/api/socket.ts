import { io, type Socket } from 'socket.io-client';
import { DASHBOARD_NAMESPACE } from '@pancafe/shared';
import { getAccessToken } from './client';

let socket: Socket | null = null;

/** Lazily connects the dashboard namespace with the current access token. */
export function getSocket(): Socket {
  if (socket) return socket;
  socket = io(DASHBOARD_NAMESPACE, {
    autoConnect: true,
    auth: (cb) => cb({ token: getAccessToken() }),
    reconnectionDelay: 2000,
    reconnectionDelayMax: 10000,
  });
  return socket;
}

export function disconnectSocket(): void {
  socket?.disconnect();
  socket = null;
}

/** Subscribe to an event; returns a cleanup function for useEffect. */
export function onSocket<T = unknown>(event: string, handler: (payload: T) => void): () => void {
  const s = getSocket();
  s.on(event, handler as (payload: unknown) => void);
  return () => {
    s.off(event, handler as (payload: unknown) => void);
  };
}
