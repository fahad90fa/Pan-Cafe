/**
 * OPTIONAL SignalR adapter — use this ONLY when pairing the React dashboard
 * with the C#/.NET server (dotnet/), which speaks SignalR instead of socket.io.
 *
 * The default `socket.ts` targets the Node/TypeScript server (socket.io). To
 * switch to the .NET server:
 *   1. npm i @microsoft/signalr
 *   2. Replace the imports of './socket' with './socket.signalr'
 *      (both expose the same onSocket / disconnectSocket API), OR rename this
 *      file over socket.ts.
 *
 * The server's DashboardHub reads the access token from the `access_token`
 * query string; event names are identical to the socket.io contract.
 */
import {
  HubConnection,
  HubConnectionBuilder,
  HttpTransportType,
} from '@microsoft/signalr';
import { getAccessToken } from './client';

let connection: HubConnection | null = null;
const handlers = new Map<string, Set<(payload: unknown) => void>>();

function ensureConnection(): HubConnection {
  if (connection) return connection;
  connection = new HubConnectionBuilder()
    .withUrl('/hubs/dashboard', {
      accessTokenFactory: () => getAccessToken() ?? '',
      transport: HttpTransportType.WebSockets | HttpTransportType.LongPolling,
    })
    .withAutomaticReconnect([0, 2000, 5000, 10000])
    .build();
  // Re-bind every known event to the live connection.
  for (const event of handlers.keys()) bindEvent(event);
  connection.start().catch(() => undefined);
  return connection;
}

function bindEvent(event: string): void {
  connection?.on(event, (payload: unknown) => {
    handlers.get(event)?.forEach((h) => h(payload));
  });
}

export function getSocket(): HubConnection {
  return ensureConnection();
}

export function disconnectSocket(): void {
  connection?.stop().catch(() => undefined);
  connection = null;
  handlers.clear();
}

/** Subscribe to a server event; returns a cleanup function for useEffect. */
export function onSocket<T = unknown>(event: string, handler: (payload: T) => void): () => void {
  ensureConnection();
  if (!handlers.has(event)) {
    handlers.set(event, new Set());
    bindEvent(event);
  }
  handlers.get(event)!.add(handler as (payload: unknown) => void);
  return () => handlers.get(event)?.delete(handler as (payload: unknown) => void);
}
