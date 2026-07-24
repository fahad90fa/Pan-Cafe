/**
 * Every realtime event name used across the WebSocket links.
 * Dashboard <-> server events live on the `/dashboard` namespace,
 * agent <-> server events on the `/agent` namespace.
 */

export const DASHBOARD_NAMESPACE = '/dashboard';
export const AGENT_NAMESPACE = '/agent';

/** Server -> dashboard */
export const EV_COMPUTERS_CHANGED = 'computers:changed';
export const EV_SESSION_STARTED = 'session:started';
export const EV_SESSION_ENDED = 'session:ended';
export const EV_SESSION_TICK = 'session:tick';
export const EV_SESSION_WARNING = 'session:warning';
export const EV_AGENT_ONLINE = 'agent:online';
export const EV_AGENT_OFFLINE = 'agent:offline';
export const EV_STOCK_LOW = 'stock:low';
export const EV_SCREENSHOT_READY = 'screenshot:ready'; // { computerId, dataUrl, capturedAt }

/** Server -> agent */
export const EV_AGENT_UNLOCK = 'agent:unlock';
export const EV_AGENT_LOCK = 'agent:lock';
export const EV_AGENT_UPDATE = 'agent:update'; // refreshed session view (timer)
export const EV_AGENT_COMMAND = 'agent:command'; // RemoteCommandPayload
export const EV_AGENT_WARNING = 'agent:warning'; // { remainingSeconds }
export const EV_AGENT_SCREENSHOT = 'agent:screenshot'; // { requestId, maxWidth } capture request

/** Agent -> server */
export const EV_AGENT_HELLO = 'agent:hello'; // { agentVersion }
export const EV_AGENT_HEARTBEAT = 'agent:heartbeat';
export const EV_AGENT_SCREENSHOT_DATA = 'agent:screenshot:data'; // { requestId, dataUrl }
