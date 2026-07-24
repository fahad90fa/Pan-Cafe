/**
 * Canonical domain types shared by server, admin dashboard and client agent.
 * All money values are integers in minor units (e.g. paisa / cents).
 * All string-union "enums" exist because SQLite has no native enums.
 */

export type StaffRole = 'ADMIN' | 'CASHIER';

export type ComputerStatus =
  | 'OFFLINE' // agent not connected
  | 'LOCKED' // agent connected, no session
  | 'IN_SESSION' // active session running
  | 'MAINTENANCE'; // hidden from customers

export type SessionMode =
  | 'PREPAID_TIME' // fixed minutes paid up-front
  | 'OPEN_TIME' // pay at the end for elapsed time
  | 'MEMBER_BALANCE'; // draws down the member's prepaid balance

export type SessionStatus = 'ACTIVE' | 'COMPLETED' | 'CANCELLED';

export type TariffKind = 'HOURLY' | 'PACKAGE';

export type MemberTxType = 'TOPUP' | 'SPEND' | 'REFUND' | 'ADJUST';

export type StockMoveType = 'PURCHASE' | 'SALE' | 'ADJUST' | 'WASTE';

export type OrderStatus = 'PAID' | 'ON_SESSION' | 'CANCELLED';

export type PaymentMethod = 'CASH' | 'CARD' | 'MEMBER_BALANCE';

export type RemoteCommandType =
  | 'LOCK'
  | 'UNLOCK'
  | 'MESSAGE'
  | 'RESTART'
  | 'SHUTDOWN'
  | 'MUTE'
  | 'UNMUTE'
  | 'FREEZE_INPUT' // block keyboard + mouse without hiding the screen
  | 'UNFREEZE_INPUT';

/** A screenshot pushed from an agent and relayed to dashboards. */
export interface ScreenshotFrame {
  computerId: string;
  dataUrl: string;
  capturedAt: string;
}

export interface StaffUserDTO {
  id: string;
  username: string;
  displayName: string;
  role: StaffRole;
  active: boolean;
  mustChangePassword: boolean;
  createdAt: string;
}

export interface ComputerDTO {
  id: string;
  name: string;
  zone: string;
  status: ComputerStatus;
  enrolled: boolean;
  lastSeenAt: string | null;
  agentVersion: string | null;
  ipAddress: string | null;
  specs: string | null;
  active: boolean;
  /** present only while a session is running */
  activeSession?: ActiveSessionInfo | null;
}

export interface ActiveSessionInfo {
  id: string;
  computerId: string;
  computerName: string;
  memberId: string | null;
  memberName: string | null;
  mode: SessionMode;
  tariffId: string | null;
  tariffName: string | null;
  pricePerHour: number;
  startedAt: string;
  plannedMinutes: number | null;
  /** seconds remaining; null for OPEN_TIME */
  remainingSeconds: number | null;
  elapsedSeconds: number;
  /** running cost so far in minor units */
  currentCost: number;
  pausedAt: string | null;
}

export interface TariffDTO {
  id: string;
  name: string;
  kind: TariffKind;
  pricePerHour: number;
  fixedMinutes: number | null;
  fixedPrice: number | null;
  description: string | null;
  isDefault: boolean;
  active: boolean;
}

export interface MemberDTO {
  id: string;
  code: string;
  fullName: string;
  phone: string | null;
  email: string | null;
  balance: number;
  active: boolean;
  notes: string | null;
  createdAt: string;
  totalSpent?: number;
}

export interface ProductDTO {
  id: string;
  name: string;
  sku: string | null;
  category: string;
  purchasePrice: number;
  salePrice: number;
  stockQty: number;
  lowStockThreshold: number;
  active: boolean;
}

export interface OrderItemDTO {
  id: string;
  productId: string;
  productName: string;
  qty: number;
  unitPrice: number;
  total: number;
}

export interface OrderDTO {
  id: string;
  sessionId: string | null;
  memberId: string | null;
  staffId: string;
  status: OrderStatus;
  total: number;
  createdAt: string;
  items: OrderItemDTO[];
}

export interface ShiftDTO {
  id: string;
  staffId: string;
  staffName: string;
  openedAt: string;
  closedAt: string | null;
  openingCash: number;
  closingCash: number | null;
  expectedCash: number | null;
  notes: string | null;
}

export interface SettingsDTO {
  cafeName: string;
  currency: string;
  language: string;
  theme: string;
  sessionWarningMinutes: number;
  currencySymbol: string;
}

export interface AuditLogDTO {
  id: string;
  staffId: string | null;
  staffName: string | null;
  action: string;
  entity: string;
  entityId: string | null;
  detail: string | null;
  ip: string | null;
  createdAt: string;
}

/** Payload the agent shows on the lock/session screens */
export interface AgentSessionView {
  sessionId: string;
  mode: SessionMode;
  startedAt: string;
  plannedMinutes: number | null;
  remainingSeconds: number | null;
  memberName: string | null;
  cafeName: string;
}

export interface RemoteCommandPayload {
  type: RemoteCommandType;
  message?: string;
}
