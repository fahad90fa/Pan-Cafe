import { AnimatePresence, motion } from 'framer-motion';
import {
  Activity,
  AlertTriangle,
  Banknote,
  CheckCircle2,
  Clock,
  Copy,
  KeyRound,
  Lock,
  MonitorOff,
  Pause,
  Pencil,
  Play,
  Plus,
  Power,
  RotateCcw,
  Search,
  Send,
  Square,
  Timer,
  Trash2,
  User,
  Wifi,
  Wrench,
  type LucideIcon,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import {
  EV_AGENT_OFFLINE,
  EV_AGENT_ONLINE,
  EV_COMPUTERS_CHANGED,
  EV_SESSION_ENDED,
  EV_SESSION_STARTED,
  EV_SESSION_TICK,
} from '@pancafe/shared';
import type {
  ActiveSessionInfo,
  ComputerDTO,
  ComputerStatus,
  MemberDTO,
  PaymentMethod,
  SessionMode,
  SessionStatus,
  TariffDTO,
} from '@pancafe/shared';
import { api } from '../api/client';
import { onSocket } from '../api/socket';
import {
  Badge,
  Button,
  EmptyState,
  Field,
  Input,
  Modal,
  PageHeader,
  Select,
  SkeletonRows,
  StatTile,
  cn,
} from '../components/ui';
import { fmtClock, fmtDateTime, fmtDuration, fmtMoney, fmtTime } from '../lib/format';
import { useAuth } from '../store/auth';
import { toast } from '../store/toasts';

/* ---------- local types & helpers ---------- */

interface TodayReport {
  revenue: { CASH: number; CARD: number; MEMBER_BALANCE: number; total: number };
}

interface EndSessionResult {
  sessionId: string;
  status: SessionStatus;
  elapsedSeconds: number;
  timeCost: number;
  ordersTotal: number;
  totalDue: number;
  collected: number;
}

interface ConfirmRequest {
  title: string;
  message: string;
  label: string;
  action: () => Promise<void>;
}

function errMsg(e: unknown): string {
  return e instanceof Error ? e.message : 'Unexpected error';
}

const MODE_LABEL: Record<SessionMode, string> = {
  PREPAID_TIME: 'Prepaid',
  OPEN_TIME: 'Open time',
  MEMBER_BALANCE: 'Member balance',
};

const MODES: { value: SessionMode; label: string; icon: LucideIcon }[] = [
  { value: 'PREPAID_TIME', label: 'Prepaid', icon: Clock },
  { value: 'OPEN_TIME', label: 'Open time', icon: Timer },
  { value: 'MEMBER_BALANCE', label: 'Member', icon: User },
];

const STATUS_META: Record<
  ComputerStatus,
  { label: string; tone: 'neutral' | 'accent' | 'good' | 'warning'; dot: string; card: string }
> = {
  OFFLINE: {
    label: 'Offline',
    tone: 'neutral',
    dot: 'bg-muted',
    card: 'border-line opacity-55 hover:opacity-85',
  },
  LOCKED: {
    label: 'Ready',
    tone: 'accent',
    dot: 'bg-accent',
    card: 'border-accent/40 ring-1 ring-accent/20 hover:border-accent/70',
  },
  IN_SESSION: {
    label: 'In session',
    tone: 'good',
    dot: 'bg-good',
    card: 'border-good/40 shadow-[0_0_24px_rgba(12,163,12,0.15)] hover:border-good/70',
  },
  MAINTENANCE: {
    label: 'Maintenance',
    tone: 'warning',
    dot: 'bg-warning',
    card: 'border-warning/40 hover:border-warning/60',
  },
};

function methodOptions(hasMember: boolean): PaymentMethod[] {
  return hasMember ? ['CASH', 'CARD', 'MEMBER_BALANCE'] : ['CASH', 'CARD'];
}

const METHOD_LABEL: Record<PaymentMethod, string> = {
  CASH: 'Cash',
  CARD: 'Card',
  MEMBER_BALANCE: 'Member balance',
};

/* ---------- small presentational bits ---------- */

function InfoCell({
  label,
  value,
  mono = false,
  className,
}: {
  label: string;
  value: ReactNode;
  mono?: boolean;
  className?: string;
}) {
  return (
    <div className="rounded-xl border border-line bg-card-2 px-3 py-2">
      <p className="text-[10px] font-medium uppercase tracking-wider text-muted">{label}</p>
      <p className={cn('mt-0.5 text-sm font-semibold text-ink', mono && 'font-mono tabular-nums', className)}>
        {value}
      </p>
    </div>
  );
}

/* ---------- floor card ---------- */

function ComputerCard({
  computer: c,
  index,
  onClick,
}: {
  computer: ComputerDTO;
  index: number;
  onClick: () => void;
}) {
  const s = c.activeSession;
  const paused = !!s?.pausedAt;
  const meta = STATUS_META[c.status];
  return (
    <motion.button
      type="button"
      onClick={onClick}
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, scale: 0.96 }}
      transition={{ duration: 0.25, ease: 'easeOut', delay: Math.min(index * 0.03, 0.4) }}
      className={cn('group flex flex-col rounded-2xl border bg-card p-4 text-left transition-colors', meta.card)}
    >
      <div className="flex items-start justify-between gap-2">
        <span className="truncate text-base font-bold text-ink">{c.name}</span>
        <span className="relative mt-1 flex h-2.5 w-2.5 shrink-0">
          {c.status === 'IN_SESSION' && !paused && (
            <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-good opacity-50" />
          )}
          <span className={cn('relative inline-flex h-2.5 w-2.5 rounded-full', meta.dot)} />
        </span>
      </div>
      <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
        <Badge tone="neutral">{c.zone}</Badge>
        {paused && <Badge tone="warning">Paused</Badge>}
      </div>
      <div className="mt-3">
        {c.status === 'IN_SESSION' && s ? (
          <>
            <p className="font-mono text-xl font-bold tabular-nums text-[#4ade80]">
              {fmtClock(s.remainingSeconds ?? s.elapsedSeconds)}
            </p>
            <p className="text-[10px] uppercase tracking-wider text-muted">
              {s.remainingSeconds !== null ? 'remaining' : 'elapsed'}
            </p>
            <div className="mt-2 flex items-center justify-between gap-2 text-xs">
              <span className="flex min-w-0 items-center gap-1 text-ink-2">
                <User size={11} className="shrink-0 text-muted" />
                <span className="truncate">{s.memberName ?? 'Guest'}</span>
              </span>
              <span className="shrink-0 font-semibold text-ink">{fmtMoney(s.currentCost)}</span>
            </div>
          </>
        ) : c.status === 'LOCKED' ? (
          <>
            <p className="text-lg font-bold tracking-[0.2em] text-accent">READY</p>
            <p className="text-[10px] uppercase tracking-wider text-muted">click to start a session</p>
          </>
        ) : c.status === 'MAINTENANCE' ? (
          <>
            <p className="text-sm font-bold uppercase tracking-wider text-warning">Maintenance</p>
            <p className="text-[10px] text-muted">hidden from customers</p>
          </>
        ) : (
          <>
            <p className="text-sm font-semibold text-muted">Offline</p>
            <p className="truncate text-[10px] text-muted">
              {c.enrolled
                ? c.lastSeenAt
                  ? `last seen ${fmtDateTime(c.lastSeenAt)}`
                  : 'never connected'
                : 'agent not enrolled'}
            </p>
          </>
        )}
      </div>
    </motion.button>
  );
}

/* ---------- start session form (LOCKED) ---------- */

interface StartSessionBody {
  computerId: string;
  mode: SessionMode;
  tariffId?: string;
  plannedMinutes?: number;
  memberId?: string;
  method?: 'CASH' | 'CARD';
}

function StartSessionForm({
  computer,
  tariffs,
  onDone,
}: {
  computer: ComputerDTO;
  tariffs: TariffDTO[];
  onDone: () => void;
}) {
  const [mode, setMode] = useState<SessionMode>('PREPAID_TIME');
  const activeTariffs = useMemo(() => tariffs.filter((t) => t.active), [tariffs]);
  const hourlyTariffs = useMemo(() => activeTariffs.filter((t) => t.kind === 'HOURLY'), [activeTariffs]);
  const options = mode === 'PREPAID_TIME' ? activeTariffs : hourlyTariffs;

  const [tariffId, setTariffId] = useState<string>(() => {
    const def = activeTariffs.find((t) => t.isDefault) ?? activeTariffs[0];
    return def?.id ?? '';
  });
  useEffect(() => {
    if (!options.some((t) => t.id === tariffId)) {
      const def = options.find((t) => t.isDefault) ?? options[0];
      setTariffId(def?.id ?? '');
    }
  }, [options, tariffId]);

  const tariff = options.find((t) => t.id === tariffId) ?? null;
  const isPackage = tariff?.kind === 'PACKAGE';

  const [minutesText, setMinutesText] = useState('60');
  const parsedMinutes = Math.max(0, parseInt(minutesText, 10) || 0);
  const effMinutes = isPackage ? tariff?.fixedMinutes ?? 0 : parsedMinutes;

  const [method, setMethod] = useState<'CASH' | 'CARD'>('CASH');

  // member search
  const [q, setQ] = useState('');
  const [results, setResults] = useState<MemberDTO[]>([]);
  const [searching, setSearching] = useState(false);
  const [member, setMember] = useState<MemberDTO | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (mode !== 'MEMBER_BALANCE' || member) return;
    const term = q.trim();
    if (!term) {
      setResults([]);
      return;
    }
    const t = setTimeout(() => {
      setSearching(true);
      api
        .get<MemberDTO[]>(`/members?q=${encodeURIComponent(term)}`)
        .then((rows) => setResults(rows.filter((m) => m.active)))
        .catch((e: unknown) => toast('error', 'Member search failed', errMsg(e)))
        .finally(() => setSearching(false));
    }, 300);
    return () => clearTimeout(t);
  }, [q, mode, member]);

  const price =
    mode === 'PREPAID_TIME' && tariff
      ? isPackage
        ? tariff.fixedPrice ?? 0
        : Math.round((effMinutes * tariff.pricePerHour) / 60)
      : null;

  const canStart =
    !!tariff &&
    (mode === 'PREPAID_TIME'
      ? effMinutes > 0
      : mode === 'OPEN_TIME'
        ? true
        : !!member && member.balance > 0);

  const start = async () => {
    if (!tariff || !canStart) return;
    setBusy(true);
    try {
      const body: StartSessionBody = { computerId: computer.id, mode, tariffId: tariff.id };
      if (mode === 'PREPAID_TIME') {
        body.plannedMinutes = effMinutes;
        body.method = method;
      }
      if (mode === 'MEMBER_BALANCE' && member) {
        body.memberId = member.id;
      }
      await api.post('/sessions/start', body);
      toast('success', 'Session started', `${computer.name} — ${MODE_LABEL[mode]} · ${tariff.name}`);
      onDone();
    } catch (e) {
      toast('error', 'Could not start session', errMsg(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-3 gap-2">
        {MODES.map((m) => (
          <button
            key={m.value}
            type="button"
            onClick={() => setMode(m.value)}
            className={cn(
              'flex h-16 flex-col items-center justify-center gap-1 rounded-xl border text-xs font-medium transition-all',
              mode === m.value
                ? 'border-accent/50 bg-accent/10 text-accent shadow-glow'
                : 'border-line text-ink-2 hover:border-accent/30 hover:text-ink'
            )}
          >
            <m.icon size={16} />
            {m.label}
          </button>
        ))}
      </div>

      {options.length === 0 ? (
        <p className="flex items-center gap-1.5 text-xs text-warning">
          <AlertTriangle size={12} />
          No active {mode === 'PREPAID_TIME' ? '' : 'hourly '}tariffs configured.
        </p>
      ) : (
        <Field label="Tariff">
          <Select value={tariffId} onChange={(e) => setTariffId(e.target.value)}>
            {options.map((t) => (
              <option key={t.id} value={t.id}>
                {t.kind === 'PACKAGE'
                  ? `${t.name} — ${fmtMoney(t.fixedPrice ?? 0)} (${t.fixedMinutes ?? 0} min)`
                  : `${t.name} — ${fmtMoney(t.pricePerHour)}/h`}
              </option>
            ))}
          </Select>
        </Field>
      )}

      {mode === 'PREPAID_TIME' && tariff && (
        <>
          <Field label="Minutes">
            {isPackage ? (
              <Input disabled value={`${tariff.fixedMinutes ?? 0} min — fixed by package`} />
            ) : (
              <div className="flex flex-wrap items-center gap-2">
                {[30, 60, 120, 180].map((p) => (
                  <button
                    key={p}
                    type="button"
                    onClick={() => setMinutesText(String(p))}
                    className={cn(
                      'h-8 rounded-lg border px-3 text-xs font-medium transition-colors',
                      parsedMinutes === p
                        ? 'border-accent/50 bg-accent/10 text-accent'
                        : 'border-line text-ink-2 hover:border-accent/30 hover:text-ink'
                    )}
                  >
                    {p}m
                  </button>
                ))}
                <Input
                  type="number"
                  min={1}
                  className="!h-8 w-24 text-xs"
                  value={minutesText}
                  onChange={(e) => setMinutesText(e.target.value)}
                  placeholder="custom"
                />
              </div>
            )}
          </Field>
          <Field label="Payment method">
            <Select value={method} onChange={(e) => setMethod(e.target.value as 'CASH' | 'CARD')}>
              <option value="CASH">Cash</option>
              <option value="CARD">Card</option>
            </Select>
          </Field>
          <div className="flex items-center justify-between rounded-xl border border-line bg-card-2 p-3">
            <span className="text-xs text-muted">Price to collect now</span>
            <span className="text-lg font-bold text-accent">{fmtMoney(price ?? 0)}</span>
          </div>
        </>
      )}

      {mode === 'OPEN_TIME' && tariff && (
        <div className="flex items-center justify-between rounded-xl border border-line bg-card-2 p-3">
          <span className="text-xs text-muted">Billed at end of session</span>
          <span className="text-sm font-bold text-ink">{fmtMoney(tariff.pricePerHour)} / hour</span>
        </div>
      )}

      {mode === 'MEMBER_BALANCE' && (
        <div className="space-y-2">
          {member ? (
            <div className="flex items-center justify-between rounded-xl border border-line bg-card-2 p-3">
              <div className="min-w-0">
                <p className="truncate text-sm font-semibold text-ink">{member.fullName}</p>
                <p className="text-xs text-muted">{member.code}</p>
              </div>
              <div className="shrink-0 text-right">
                <p className={cn('text-sm font-bold', member.balance > 0 ? 'text-[#4ade80]' : 'text-[#ff8f8f]')}>
                  {fmtMoney(member.balance)}
                </p>
                <button
                  type="button"
                  className="text-xs text-muted hover:text-ink"
                  onClick={() => {
                    setMember(null);
                    setQ('');
                    setResults([]);
                  }}
                >
                  change
                </button>
              </div>
            </div>
          ) : (
            <Field label="Member">
              <div className="relative">
                <Search size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
                <Input
                  className="pl-9"
                  value={q}
                  onChange={(e) => setQ(e.target.value)}
                  placeholder="Search by name, code or phone…"
                  autoFocus
                />
                {q.trim() && (
                  <div className="absolute z-10 mt-1 max-h-48 w-full overflow-y-auto rounded-xl border border-line bg-card-2 shadow-glow">
                    {searching ? (
                      <p className="px-3 py-2.5 text-xs text-muted">Searching…</p>
                    ) : results.length === 0 ? (
                      <p className="px-3 py-2.5 text-xs text-muted">No members match</p>
                    ) : (
                      results.map((m) => (
                        <button
                          key={m.id}
                          type="button"
                          onClick={() => setMember(m)}
                          className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left hover:bg-accent/10"
                        >
                          <span className="min-w-0">
                            <span className="block truncate text-xs font-semibold text-ink">{m.fullName}</span>
                            <span className="block text-[10px] text-muted">{m.code}</span>
                          </span>
                          <span
                            className={cn(
                              'shrink-0 text-xs font-bold',
                              m.balance > 0 ? 'text-[#4ade80]' : 'text-[#ff8f8f]'
                            )}
                          >
                            {fmtMoney(m.balance)}
                          </span>
                        </button>
                      ))
                    )}
                  </div>
                )}
              </div>
            </Field>
          )}
          {member && member.balance <= 0 && (
            <p className="flex items-center gap-1.5 text-xs text-[#ff8f8f]">
              <AlertTriangle size={12} />
              Balance is empty — top up before starting a member session.
            </p>
          )}
        </div>
      )}

      <Button className="w-full" icon={Play} loading={busy} disabled={!canStart} onClick={() => void start()}>
        Start session
      </Button>
    </div>
  );
}

/* ---------- live session panel (IN_SESSION) ---------- */

function SessionDetails({
  session,
  requestConfirm,
  refresh,
  close,
}: {
  session: ActiveSessionInfo;
  requestConfirm: (c: ConfirmRequest) => void;
  refresh: () => void;
  close: () => void;
}) {
  const paused = !!session.pausedAt;
  const [busy, setBusy] = useState<string | null>(null);
  const [endMethod, setEndMethod] = useState<PaymentMethod>('CASH');
  const [extendMethod, setExtendMethod] = useState<PaymentMethod>(
    session.mode === 'MEMBER_BALANCE' && session.memberId ? 'MEMBER_BALANCE' : 'CASH'
  );
  const methods = methodOptions(!!session.memberId);

  const run = async (key: string, fn: () => Promise<unknown>, success: string) => {
    setBusy(key);
    try {
      await fn();
      toast('success', success);
      refresh();
    } catch (e) {
      toast('error', 'Action failed', errMsg(e));
    } finally {
      setBusy(null);
    }
  };

  const endSession = async () => {
    setBusy('end');
    try {
      const body = session.mode === 'OPEN_TIME' ? { method: endMethod } : undefined;
      const res = await api.post<EndSessionResult>(`/sessions/${session.id}/end`, body);
      toast(
        'success',
        'Session ended',
        `${session.computerName} — total ${fmtMoney(res.totalDue)}, collected ${fmtMoney(res.collected)}`
      );
      refresh();
      close();
    } catch (e) {
      toast('error', 'Could not end session', errMsg(e));
    } finally {
      setBusy(null);
    }
  };

  const cancelSession = () => {
    requestConfirm({
      title: 'Cancel session',
      message: `Cancel the active session on ${session.computerName}? The session will be voided and no payment recorded.`,
      label: 'Cancel session',
      action: async () => {
        await api.post(`/sessions/${session.id}/cancel`);
        toast('success', 'Session cancelled', session.computerName);
        close();
        refresh();
      },
    });
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3 rounded-xl border border-good/30 bg-good/10 p-4">
        <div>
          <p className="text-[10px] font-medium uppercase tracking-wider text-muted">
            {session.remainingSeconds !== null ? 'Time remaining' : 'Time elapsed'}
          </p>
          <p className="font-mono text-3xl font-bold tabular-nums text-[#4ade80]">
            {fmtClock(session.remainingSeconds ?? session.elapsedSeconds)}
          </p>
        </div>
        <div className="text-right">
          <p className="text-[10px] font-medium uppercase tracking-wider text-muted">Running cost</p>
          <p className="text-2xl font-bold text-ink">{fmtMoney(session.currentCost)}</p>
          {paused && (
            <div className="mt-1">
              <Badge tone="warning">Paused</Badge>
            </div>
          )}
        </div>
      </div>

      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        <InfoCell label="Mode" value={MODE_LABEL[session.mode]} />
        <InfoCell
          label="Tariff"
          value={session.tariffName ? `${session.tariffName} · ${fmtMoney(session.pricePerHour)}/h` : '—'}
        />
        <InfoCell label="Member" value={session.memberName ?? 'Guest'} />
        <InfoCell label="Started" value={fmtTime(session.startedAt)} />
        <InfoCell label="Elapsed" value={fmtClock(session.elapsedSeconds)} mono />
        <InfoCell
          label="Planned"
          value={session.plannedMinutes !== null ? fmtDuration(session.plannedMinutes * 60) : 'Open'}
        />
      </div>

      <div className="space-y-3 border-t border-line pt-4">
        {session.mode === 'OPEN_TIME' && (
          <Field label="Collect payment as">
            <Select value={endMethod} onChange={(e) => setEndMethod(e.target.value as PaymentMethod)}>
              {methods.map((m) => (
                <option key={m} value={m}>
                  {METHOD_LABEL[m]}
                </option>
              ))}
            </Select>
          </Field>
        )}
        <div className="flex flex-wrap gap-2">
          <Button icon={Square} loading={busy === 'end'} onClick={() => void endSession()}>
            End session
          </Button>
          <Button
            variant="outline"
            icon={paused ? Play : Pause}
            loading={busy === 'pauseresume'}
            onClick={() =>
              void run(
                'pauseresume',
                () => api.post(`/sessions/${session.id}/${paused ? 'resume' : 'pause'}`),
                paused ? 'Session resumed' : 'Session paused'
              )
            }
          >
            {paused ? 'Resume' : 'Pause'}
          </Button>
          <Button
            variant="ghost"
            className="text-[#ff8f8f] hover:bg-critical/10 hover:text-[#ff8f8f]"
            onClick={cancelSession}
          >
            Cancel session
          </Button>
        </div>

        {session.remainingSeconds !== null && (
          <div className="space-y-2 rounded-xl border border-line bg-card-2 p-3">
            <p className="text-[10px] font-medium uppercase tracking-wider text-muted">Extend time</p>
            <div className="flex flex-wrap items-center gap-2">
              {[15, 30, 60].map((m) => (
                <Button
                  key={m}
                  size="sm"
                  variant="outline"
                  loading={busy === `extend-${m}`}
                  onClick={() =>
                    void run(
                      `extend-${m}`,
                      () => api.post(`/sessions/${session.id}/extend`, { addMinutes: m, method: extendMethod }),
                      `Added ${m} minutes to ${session.computerName}`
                    )
                  }
                >
                  +{m}m
                </Button>
              ))}
              <Select
                className="!h-8 w-36 text-xs"
                value={extendMethod}
                onChange={(e) => setExtendMethod(e.target.value as PaymentMethod)}
              >
                {methods.map((m) => (
                  <option key={m} value={m}>
                    {METHOD_LABEL[m]}
                  </option>
                ))}
              </Select>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

/* ---------- offline / enrollment panel ---------- */

function OfflinePanel({ computer, isAdmin }: { computer: ComputerDTO; isAdmin: boolean }) {
  const [token, setToken] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const generate = async () => {
    setBusy(true);
    try {
      const res = await api.post<{ enrollToken: string }>(`/computers/${computer.id}/enroll-token`);
      setToken(res.enrollToken);
      toast('success', 'Enrollment token generated');
    } catch (e) {
      toast('error', 'Could not generate token', errMsg(e));
    } finally {
      setBusy(false);
    }
  };

  const copy = async () => {
    if (!token) return;
    try {
      await navigator.clipboard.writeText(token);
      toast('success', 'Token copied to clipboard');
    } catch {
      toast('error', 'Copy failed', 'Select the token and copy it manually');
    }
  };

  if (computer.enrolled) {
    return (
      <div className="flex items-start gap-2.5 rounded-xl border border-line bg-card-2 p-3">
        <Wifi size={15} className="mt-0.5 shrink-0 text-muted" />
        <p className="text-xs text-ink-2">
          The agent on this computer is enrolled but currently offline.{' '}
          {computer.lastSeenAt ? `Last seen ${fmtDateTime(computer.lastSeenAt)}.` : 'It has never connected.'}
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <div className="flex items-start gap-2.5 rounded-xl border border-line bg-card-2 p-3">
        <KeyRound size={15} className="mt-0.5 shrink-0 text-muted" />
        <p className="text-xs text-ink-2">
          The PanCafe agent is not installed on this computer yet. Install the agent and enroll it with a
          one-time token to bring it online.
        </p>
      </div>
      {isAdmin ? (
        token ? (
          <div className="space-y-2">
            <div className="flex gap-2">
              <Input readOnly value={token} className="font-mono text-xs" onFocus={(e) => e.target.select()} />
              <Button variant="outline" icon={Copy} onClick={() => void copy()}>
                Copy
              </Button>
            </div>
            <p className="flex items-center gap-1.5 text-xs text-warning">
              <AlertTriangle size={12} />
              This token is shown only once — copy it now and paste it into the agent installer.
            </p>
          </div>
        ) : (
          <Button icon={KeyRound} loading={busy} onClick={() => void generate()}>
            Generate enrollment token
          </Button>
        )
      ) : (
        <p className="text-xs text-muted">Ask an administrator to generate an enrollment token.</p>
      )}
    </div>
  );
}

/* ---------- admin tools ---------- */

function AdminTools({
  computer,
  requestConfirm,
  refresh,
  closeModal,
}: {
  computer: ComputerDTO;
  requestConfirm: (c: ConfirmRequest) => void;
  refresh: () => void;
  closeModal: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(computer.name);
  const [zone, setZone] = useState(computer.zone);
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState<string | null>(null);

  const online = computer.status !== 'OFFLINE';
  const inMaintenance = computer.status === 'MAINTENANCE';

  const run = async (key: string, fn: () => Promise<unknown>, success: string) => {
    setBusy(key);
    try {
      await fn();
      toast('success', success);
      refresh();
    } catch (e) {
      toast('error', 'Action failed', errMsg(e));
    } finally {
      setBusy(null);
    }
  };

  const saveEdit = async () => {
    if (!name.trim() || !zone.trim()) return;
    await run(
      'edit',
      () => api.patch(`/computers/${computer.id}`, { name: name.trim(), zone: zone.trim() }),
      'Computer updated'
    );
    setEditing(false);
  };

  const sendMessage = async () => {
    const text = msg.trim();
    if (!text) return;
    await run(
      'message',
      () => api.post(`/remote/${computer.id}/command`, { type: 'MESSAGE', message: text }),
      `Message sent to ${computer.name}`
    );
    setMsg('');
  };

  return (
    <div className="space-y-3 border-t border-line pt-4">
      <div className="flex items-center justify-between">
        <p className="text-[10px] font-semibold uppercase tracking-[0.2em] text-muted">Admin controls</p>
        <div className="flex gap-2">
          <Button size="sm" variant="ghost" icon={Pencil} onClick={() => setEditing((v) => !v)}>
            {editing ? 'Close editor' : 'Edit'}
          </Button>
          <Button
            size="sm"
            variant="danger"
            icon={Trash2}
            onClick={() =>
              requestConfirm({
                title: 'Deactivate computer',
                message: `Deactivate ${computer.name}? It will be removed from the floor map and can no longer host sessions.`,
                label: 'Deactivate',
                action: async () => {
                  await api.del(`/computers/${computer.id}`);
                  toast('success', 'Computer deactivated', computer.name);
                  closeModal();
                  refresh();
                },
              })
            }
          >
            Deactivate
          </Button>
        </div>
      </div>

      {editing && (
        <div className="space-y-2 rounded-xl border border-line bg-card-2 p-3">
          <div className="grid grid-cols-2 gap-2">
            <Field label="Name">
              <Input value={name} onChange={(e) => setName(e.target.value)} />
            </Field>
            <Field label="Zone">
              <Input value={zone} onChange={(e) => setZone(e.target.value)} />
            </Field>
          </div>
          <Button
            size="sm"
            loading={busy === 'edit'}
            disabled={!name.trim() || !zone.trim()}
            onClick={() => void saveEdit()}
          >
            Save changes
          </Button>
        </div>
      )}

      <div className="flex flex-wrap gap-2">
        <Button
          size="sm"
          variant="outline"
          icon={Wrench}
          loading={busy === 'maintenance'}
          onClick={() =>
            void run(
              'maintenance',
              () => api.post(`/computers/${computer.id}/maintenance`, { on: !inMaintenance }),
              inMaintenance ? 'Maintenance cleared' : 'Maintenance mode enabled'
            )
          }
        >
          {inMaintenance ? 'Exit maintenance' : 'Enter maintenance'}
        </Button>
        <Button
          size="sm"
          variant="outline"
          icon={Lock}
          disabled={!online}
          loading={busy === 'lock'}
          onClick={() =>
            void run('lock', () => api.post(`/remote/${computer.id}/command`, { type: 'LOCK' }), 'Lock command sent')
          }
        >
          Lock
        </Button>
        <Button
          size="sm"
          variant="outline"
          icon={RotateCcw}
          disabled={!online}
          onClick={() =>
            requestConfirm({
              title: 'Restart computer',
              message: `Restart ${computer.name}? The customer screen will go down while it reboots.`,
              label: 'Restart',
              action: async () => {
                await api.post(`/remote/${computer.id}/command`, { type: 'RESTART' });
                toast('success', 'Restart command sent', computer.name);
              },
            })
          }
        >
          Restart
        </Button>
        <Button
          size="sm"
          variant="danger"
          icon={Power}
          disabled={!online}
          onClick={() =>
            requestConfirm({
              title: 'Shut down computer',
              message: `Shut down ${computer.name}? Someone will need to power it back on physically.`,
              label: 'Shut down',
              action: async () => {
                await api.post(`/remote/${computer.id}/command`, { type: 'SHUTDOWN' });
                toast('success', 'Shutdown command sent', computer.name);
              },
            })
          }
        >
          Shutdown
        </Button>
      </div>

      <div className="flex gap-2">
        <Input
          value={msg}
          onChange={(e) => setMsg(e.target.value)}
          placeholder="Message to show on the customer screen…"
          disabled={!online}
          onKeyDown={(e) => e.key === 'Enter' && void sendMessage()}
        />
        <Button
          variant="outline"
          icon={Send}
          disabled={!online || !msg.trim()}
          loading={busy === 'message'}
          onClick={() => void sendMessage()}
        >
          Send
        </Button>
      </div>
    </div>
  );
}

/* ---------- add computer modal ---------- */

function AddComputerModal({
  open,
  onClose,
  onCreated,
}: {
  open: boolean;
  onClose: () => void;
  onCreated: () => void;
}) {
  const [name, setName] = useState('');
  const [zone, setZone] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    if (!name.trim() || !zone.trim()) return;
    setBusy(true);
    try {
      await api.post('/computers', { name: name.trim(), zone: zone.trim() });
      toast('success', 'Computer added', name.trim());
      setName('');
      setZone('');
      onCreated();
      onClose();
    } catch (e) {
      toast('error', 'Could not add computer', errMsg(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Add computer"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button icon={Plus} loading={busy} disabled={!name.trim() || !zone.trim()} onClick={() => void submit()}>
            Add computer
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <Field label="Name">
          <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="PC-01" autoFocus />
        </Field>
        <Field label="Zone">
          <Input
            value={zone}
            onChange={(e) => setZone(e.target.value)}
            placeholder="Main Hall"
            onKeyDown={(e) => e.key === 'Enter' && void submit()}
          />
        </Field>
      </div>
    </Modal>
  );
}

/* ---------- page ---------- */

export default function FloorMap() {
  const isAdmin = useAuth((s) => s.staff?.role === 'ADMIN');

  const [computers, setComputers] = useState<ComputerDTO[] | null>(null);
  const [revenue, setRevenue] = useState<number | null>(null);
  const [tariffs, setTariffs] = useState<TariffDTO[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [addOpen, setAddOpen] = useState(false);
  const [confirm, setConfirm] = useState<ConfirmRequest | null>(null);
  const [confirmBusy, setConfirmBusy] = useState(false);

  const fetchComputers = useCallback(async () => {
    try {
      setComputers(await api.get<ComputerDTO[]>('/computers'));
    } catch (e) {
      toast('error', 'Could not load computers', errMsg(e));
      setComputers((prev) => prev ?? []);
    }
  }, []);

  const fetchRevenue = useCallback(async () => {
    try {
      const rep = await api.get<TodayReport>('/reports/today');
      setRevenue(rep.revenue.total);
    } catch (e) {
      toast('error', 'Could not load today’s revenue', errMsg(e));
    }
  }, []);

  const fetchTariffs = useCallback(async () => {
    try {
      setTariffs(await api.get<TariffDTO[]>('/tariffs'));
    } catch (e) {
      toast('error', 'Could not load tariffs', errMsg(e));
    }
  }, []);

  const refresh = useCallback(() => {
    void fetchComputers();
    void fetchRevenue();
  }, [fetchComputers, fetchRevenue]);

  useEffect(() => {
    void fetchComputers();
    void fetchRevenue();
    void fetchTariffs();
  }, [fetchComputers, fetchRevenue, fetchTariffs]);

  // realtime: structural changes -> refetch; ticks -> merge session numbers in place
  useEffect(() => {
    const offs = [
      onSocket(EV_COMPUTERS_CHANGED, refresh),
      onSocket(EV_SESSION_STARTED, refresh),
      onSocket(EV_SESSION_ENDED, refresh),
      onSocket(EV_AGENT_ONLINE, refresh),
      onSocket(EV_AGENT_OFFLINE, refresh),
      onSocket<ActiveSessionInfo[]>(EV_SESSION_TICK, (sessions) => {
        setComputers((prev) =>
          prev
            ? prev.map((c) => {
                const s = sessions.find((x) => x.computerId === c.id);
                return s ? { ...c, status: 'IN_SESSION' as ComputerStatus, activeSession: s } : c;
              })
            : prev
        );
      }),
    ];
    return () => offs.forEach((off) => off());
  }, [refresh]);

  // smooth 1s local tick between server ticks
  useEffect(() => {
    const t = setInterval(() => {
      setComputers((prev) => {
        if (!prev) return prev;
        let changed = false;
        const next = prev.map((c) => {
          const s = c.activeSession;
          if (!s || s.pausedAt) return c;
          changed = true;
          return {
            ...c,
            activeSession: {
              ...s,
              elapsedSeconds: s.elapsedSeconds + 1,
              remainingSeconds: s.remainingSeconds === null ? null : Math.max(0, s.remainingSeconds - 1),
            },
          };
        });
        return changed ? next : prev;
      });
    }, 1000);
    return () => clearInterval(t);
  }, []);

  const visible = useMemo(() => (computers ?? []).filter((c) => c.active), [computers]);

  const zones = useMemo(() => {
    const map = new Map<string, ComputerDTO[]>();
    for (const c of visible) {
      const list = map.get(c.zone) ?? [];
      list.push(c);
      map.set(c.zone, list);
    }
    return [...map.entries()]
      .sort((a, b) => a[0].localeCompare(b[0]))
      .map(([zone, list]) => ({
        zone,
        list: [...list].sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true })),
      }));
  }, [visible]);

  const stats = useMemo(
    () => ({
      total: visible.length,
      online: visible.filter((c) => c.status !== 'OFFLINE').length,
      inSession: visible.filter((c) => c.status === 'IN_SESSION').length,
      ready: visible.filter((c) => c.status === 'LOCKED').length,
    }),
    [visible]
  );

  const selected = useMemo(
    () => computers?.find((c) => c.id === selectedId) ?? null,
    [computers, selectedId]
  );
  const selectedMeta = selected ? STATUS_META[selected.status] : null;

  const closeSelected = useCallback(() => setSelectedId(null), []);

  const runConfirm = async () => {
    if (!confirm) return;
    setConfirmBusy(true);
    try {
      await confirm.action();
      setConfirm(null);
    } catch (e) {
      toast('error', 'Action failed', errMsg(e));
    } finally {
      setConfirmBusy(false);
    }
  };

  return (
    <>
      <PageHeader
        title="Floor Map"
        sub="Live status of every computer on the floor"
        actions={
          isAdmin ? (
            <Button icon={Plus} onClick={() => setAddOpen(true)}>
              Add computer
            </Button>
          ) : undefined
        }
      />

      <motion.div
        initial={{ opacity: 0, y: 8 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.25, ease: 'easeOut' }}
        className="mb-6 grid grid-cols-2 gap-3 lg:grid-cols-4"
      >
        <StatTile label="PCs online" value={stats.online} sub={`of ${stats.total} total`} icon={Wifi} />
        <StatTile label="In session" value={stats.inSession} icon={Activity} accent={stats.inSession > 0} />
        <StatTile label="Ready" value={stats.ready} icon={CheckCircle2} />
        <StatTile
          label="Revenue today"
          value={revenue === null ? '—' : fmtMoney(revenue)}
          sub="all payment methods"
          icon={Banknote}
        />
      </motion.div>

      {computers === null ? (
        <SkeletonRows rows={6} />
      ) : zones.length === 0 ? (
        <EmptyState
          icon={MonitorOff}
          title="No computers yet"
          sub="Add your first computer to start building the floor map."
          action={
            isAdmin ? (
              <Button icon={Plus} onClick={() => setAddOpen(true)}>
                Add computer
              </Button>
            ) : undefined
          }
        />
      ) : (
        <div className="space-y-8">
          {zones.map((z) => (
            <motion.section
              key={z.zone}
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.25, ease: 'easeOut' }}
            >
              <div className="mb-3 flex items-center gap-3">
                <h2 className="text-xs font-semibold uppercase tracking-[0.2em] text-muted">{z.zone}</h2>
                <span className="h-px flex-1 bg-line" />
                <Badge tone="neutral">
                  {z.list.length} {z.list.length === 1 ? 'PC' : 'PCs'}
                </Badge>
              </div>
              <div className="grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
                <AnimatePresence>
                  {z.list.map((c, i) => (
                    <ComputerCard key={c.id} computer={c} index={i} onClick={() => setSelectedId(c.id)} />
                  ))}
                </AnimatePresence>
              </div>
            </motion.section>
          ))}
        </div>
      )}

      {/* computer detail modal */}
      <Modal
        open={!!selected}
        onClose={closeSelected}
        title={selected ? `${selected.name} — ${selected.zone}` : ''}
        wide
      >
        {selected && selectedMeta && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-2 text-[11px] text-muted">
              <Badge tone={selectedMeta.tone}>{selectedMeta.label}</Badge>
              <Badge tone="neutral">{selected.zone}</Badge>
              {selected.agentVersion && <span>agent v{selected.agentVersion}</span>}
              {selected.ipAddress && <span>{selected.ipAddress}</span>}
            </div>

            {selected.status === 'LOCKED' && (
              <StartSessionForm
                key={selected.id}
                computer={selected}
                tariffs={tariffs}
                onDone={() => {
                  refresh();
                  closeSelected();
                }}
              />
            )}

            {selected.status === 'IN_SESSION' && selected.activeSession && (
              <SessionDetails
                key={selected.activeSession.id}
                session={selected.activeSession}
                requestConfirm={setConfirm}
                refresh={refresh}
                close={closeSelected}
              />
            )}

            {selected.status === 'OFFLINE' && (
              <OfflinePanel key={selected.id} computer={selected} isAdmin={isAdmin} />
            )}

            {selected.status === 'MAINTENANCE' && (
              <div className="flex items-start gap-2.5 rounded-xl border border-warning/30 bg-warning/10 p-3">
                <Wrench size={15} className="mt-0.5 shrink-0 text-warning" />
                <p className="text-xs text-ink-2">
                  This computer is under maintenance and hidden from customers.
                  {isAdmin ? ' Use the admin controls below to bring it back online.' : ''}
                </p>
              </div>
            )}

            {isAdmin && (
              <AdminTools
                key={`admin-${selected.id}`}
                computer={selected}
                requestConfirm={setConfirm}
                refresh={refresh}
                closeModal={closeSelected}
              />
            )}
          </div>
        )}
      </Modal>

      <AddComputerModal open={addOpen} onClose={() => setAddOpen(false)} onCreated={refresh} />

      {/* generic destructive confirmation */}
      <Modal
        open={!!confirm}
        onClose={() => {
          if (!confirmBusy) setConfirm(null);
        }}
        title={confirm?.title ?? 'Confirm'}
        footer={
          <>
            <Button variant="ghost" disabled={confirmBusy} onClick={() => setConfirm(null)}>
              Keep as is
            </Button>
            <Button variant="danger" loading={confirmBusy} onClick={() => void runConfirm()}>
              {confirm?.label ?? 'Confirm'}
            </Button>
          </>
        }
      >
        <p className="text-sm text-ink-2">{confirm?.message}</p>
      </Modal>
    </>
  );
}
