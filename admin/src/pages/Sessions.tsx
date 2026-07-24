import { AnimatePresence, motion } from 'framer-motion';
import {
  ChevronLeft,
  ChevronRight,
  History as HistoryIcon,
  MonitorPlay,
  Pause,
  Play,
  RefreshCw,
  Square,
  Timer,
  XCircle,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import type {
  ActiveSessionInfo,
  PaymentMethod,
  SessionMode,
  SessionStatus,
} from '@pancafe/shared';
import { EV_SESSION_ENDED, EV_SESSION_STARTED, EV_SESSION_TICK } from '@pancafe/shared';
import { api } from '../api/client';
import { onSocket } from '../api/socket';
import {
  Badge,
  Button,
  Card,
  CardHeader,
  EmptyState,
  Field,
  Input,
  Modal,
  PageHeader,
  Select,
  SkeletonRows,
  Table,
  Td,
  Th,
  cn,
} from '../components/ui';
import { fmtClock, fmtDateTime, fmtDuration, fmtMoney, fmtTime } from '../lib/format';
import { toast } from '../store/toasts';

const TAKE = 25;

interface HistoryRow {
  id: string;
  computerName: string;
  memberName: string | null;
  staffName: string;
  mode: SessionMode;
  status: SessionStatus;
  startedAt: string;
  endedAt: string | null;
  plannedMinutes: number | null;
  amountDue: number;
  amountPaid: number;
}

interface HistoryPage {
  rows: HistoryRow[];
  total: number;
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

const MODE_META: Record<SessionMode, { label: string; tone: 'info' | 'accent' | 'good' }> = {
  PREPAID_TIME: { label: 'Prepaid', tone: 'info' },
  OPEN_TIME: { label: 'Open time', tone: 'accent' },
  MEMBER_BALANCE: { label: 'Balance', tone: 'good' },
};

const STATUS_TONE: Record<SessionStatus, 'accent' | 'good' | 'critical'> = {
  ACTIVE: 'accent',
  COMPLETED: 'good',
  CANCELLED: 'critical',
};

function errMsg(e: unknown): string | undefined {
  return e instanceof Error ? e.message : undefined;
}

export default function Sessions() {
  /* ---------- active sessions ---------- */
  const [activeData, setActiveData] = useState<{ list: ActiveSessionInfo[]; at: number } | null>(
    null
  );
  const [activeLoading, setActiveLoading] = useState(true);
  const [now, setNow] = useState(() => Date.now());

  /* ---------- history ---------- */
  const [historyPage, setHistoryPage] = useState(0);
  const [history, setHistory] = useState<HistoryPage | null>(null);
  const [historyLoading, setHistoryLoading] = useState(true);
  const [historyKey, setHistoryKey] = useState(0);

  /* ---------- modals & busy ---------- */
  const [busy, setBusy] = useState<string | null>(null);
  const [endTarget, setEndTarget] = useState<ActiveSessionInfo | null>(null);
  const [endMethod, setEndMethod] = useState<PaymentMethod>('CASH');
  const [extendTarget, setExtendTarget] = useState<ActiveSessionInfo | null>(null);
  const [extendMinutes, setExtendMinutes] = useState('30');
  const [extendMethod, setExtendMethod] = useState<PaymentMethod>('CASH');
  const [cancelTarget, setCancelTarget] = useState<ActiveSessionInfo | null>(null);

  const loadActive = useCallback(async (silent = false) => {
    if (!silent) setActiveLoading(true);
    try {
      const list = await api.get<ActiveSessionInfo[]>('/sessions/active');
      setActiveData({ list, at: Date.now() });
    } catch (e) {
      toast('error', 'Failed to load active sessions', errMsg(e));
    } finally {
      if (!silent) setActiveLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadActive();
  }, [loadActive]);

  // 1s local ticking between server ticks
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, []);

  // realtime updates
  useEffect(() => {
    const offTick = onSocket<ActiveSessionInfo[]>(EV_SESSION_TICK, (list) =>
      setActiveData({ list, at: Date.now() })
    );
    const offStarted = onSocket(EV_SESSION_STARTED, () => void loadActive(true));
    const offEnded = onSocket(EV_SESSION_ENDED, () => {
      void loadActive(true);
      setHistoryKey((k) => k + 1);
    });
    return () => {
      offTick();
      offStarted();
      offEnded();
    };
  }, [loadActive]);

  // history fetch
  useEffect(() => {
    let cancelled = false;
    setHistoryLoading(true);
    api
      .get<HistoryPage>(`/sessions/history?take=${TAKE}&skip=${historyPage * TAKE}`)
      .then((data) => {
        if (!cancelled) setHistory(data);
      })
      .catch((e: unknown) => {
        if (!cancelled) toast('error', 'Failed to load session history', errMsg(e));
      })
      .finally(() => {
        if (!cancelled) setHistoryLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [historyPage, historyKey]);

  const refreshAll = useCallback(() => {
    void loadActive(true);
    setHistoryKey((k) => k + 1);
  }, [loadActive]);

  const activeRows = useMemo(() => {
    if (!activeData) return [];
    const drift = Math.max(0, Math.floor((now - activeData.at) / 1000));
    return activeData.list.map((s) => {
      const paused = s.pausedAt !== null;
      const elapsed = paused ? s.elapsedSeconds : s.elapsedSeconds + drift;
      const remaining =
        s.remainingSeconds === null
          ? null
          : paused
            ? s.remainingSeconds
            : Math.max(0, s.remainingSeconds - drift);
      return { s, elapsed, remaining, paused };
    });
  }, [activeData, now]);

  /* ---------- mutations ---------- */

  const openEnd = (s: ActiveSessionInfo) => {
    setEndMethod(s.memberId ? 'MEMBER_BALANCE' : 'CASH');
    setEndTarget(s);
  };

  const doEnd = async () => {
    if (!endTarget) return;
    setBusy('end');
    try {
      const body = endTarget.mode === 'OPEN_TIME' ? { method: endMethod } : {};
      const res = await api.post<EndSessionResult>(`/sessions/${endTarget.id}/end`, body);
      toast(
        'success',
        `Session ended — ${endTarget.computerName}`,
        `Collected ${fmtMoney(res.collected)} · total due ${fmtMoney(res.totalDue)}`
      );
      setEndTarget(null);
      refreshAll();
    } catch (e) {
      toast('error', 'Failed to end session', errMsg(e));
    } finally {
      setBusy(null);
    }
  };

  const togglePause = async (s: ActiveSessionInfo) => {
    const action = s.pausedAt ? 'resume' : 'pause';
    setBusy(`pause:${s.id}`);
    try {
      await api.post(`/sessions/${s.id}/${action}`);
      toast('success', `${action === 'pause' ? 'Paused' : 'Resumed'} ${s.computerName}`);
      await loadActive(true);
    } catch (e) {
      toast('error', `Failed to ${action} session`, errMsg(e));
    } finally {
      setBusy(null);
    }
  };

  const openExtend = (s: ActiveSessionInfo) => {
    setExtendMinutes('30');
    setExtendMethod(s.memberId ? 'MEMBER_BALANCE' : 'CASH');
    setExtendTarget(s);
  };

  const doExtend = async () => {
    if (!extendTarget) return;
    const mins = parseInt(extendMinutes, 10);
    if (!Number.isFinite(mins) || mins <= 0) {
      toast('error', 'Enter a valid number of minutes');
      return;
    }
    setBusy('extend');
    try {
      await api.post(`/sessions/${extendTarget.id}/extend`, {
        addMinutes: mins,
        method: extendMethod,
      });
      toast('success', `Extended ${extendTarget.computerName} by ${mins} min`);
      setExtendTarget(null);
      await loadActive(true);
    } catch (e) {
      toast('error', 'Failed to extend session', errMsg(e));
    } finally {
      setBusy(null);
    }
  };

  const doCancel = async () => {
    if (!cancelTarget) return;
    setBusy('cancel');
    try {
      await api.post(`/sessions/${cancelTarget.id}/cancel`);
      toast('success', `Session cancelled — ${cancelTarget.computerName}`);
      setCancelTarget(null);
      refreshAll();
    } catch (e) {
      toast('error', 'Failed to cancel session', errMsg(e));
    } finally {
      setBusy(null);
    }
  };

  /* ---------- render ---------- */

  const total = history?.total ?? 0;
  const from = total === 0 ? 0 : historyPage * TAKE + 1;
  const to = Math.min(total, (historyPage + 1) * TAKE);

  return (
    <>
      <PageHeader
        title="Sessions"
        sub="Live session control and complete history"
        actions={
          <Button variant="outline" size="sm" icon={RefreshCw} onClick={refreshAll}>
            Refresh
          </Button>
        }
      />

      {/* ---------- Active now ---------- */}
      <motion.div
        initial={{ opacity: 0, y: 8 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.25, ease: 'easeOut' }}
      >
        <Card>
          <CardHeader
            title="Active now"
            sub={
              activeData
                ? `${activeData.list.length} running session${activeData.list.length === 1 ? '' : 's'}`
                : 'Loading…'
            }
          />
          {activeLoading ? (
            <SkeletonRows rows={4} />
          ) : activeRows.length === 0 ? (
            <EmptyState
              icon={MonitorPlay}
              title="No active sessions"
              sub="Start a session from the Floor Map to see it here."
            />
          ) : (
            <div className="p-4 pt-2">
              <Table>
                <thead>
                  <tr>
                    <Th>Computer</Th>
                    <Th>Member</Th>
                    <Th>Mode</Th>
                    <Th>Tariff</Th>
                    <Th>Started</Th>
                    <Th>Elapsed</Th>
                    <Th>Remaining</Th>
                    <Th>Cost so far</Th>
                    <Th className="text-right">Actions</Th>
                  </tr>
                </thead>
                <tbody>
                  <AnimatePresence initial={false}>
                    {activeRows.map(({ s, elapsed, remaining, paused }, i) => {
                      const warning = remaining !== null && remaining < 300;
                      return (
                        <motion.tr
                          key={s.id}
                          initial={{ opacity: 0, y: 4 }}
                          animate={{
                            opacity: 1,
                            y: 0,
                            transition: { duration: 0.2, delay: i * 0.03 },
                          }}
                          exit={{ opacity: 0, transition: { duration: 0.15 } }}
                          className={cn(warning && 'bg-warning/10')}
                        >
                          <Td className="font-medium text-ink">{s.computerName}</Td>
                          <Td>{s.memberName ?? <span className="text-muted">Guest</span>}</Td>
                          <Td>
                            <div className="flex items-center gap-1.5">
                              <Badge tone={MODE_META[s.mode].tone}>{MODE_META[s.mode].label}</Badge>
                              {paused && <Badge tone="warning">Paused</Badge>}
                            </div>
                          </Td>
                          <Td>{s.tariffName ?? <span className="text-muted">—</span>}</Td>
                          <Td>{fmtTime(s.startedAt)}</Td>
                          <Td className="font-mono text-ink tabular-nums">{fmtClock(elapsed)}</Td>
                          <Td
                            className={cn(
                              'font-mono tabular-nums',
                              warning && 'font-semibold text-warning'
                            )}
                          >
                            {remaining === null ? (
                              <span className="font-sans text-muted">open</span>
                            ) : (
                              fmtClock(remaining)
                            )}
                          </Td>
                          <Td className="text-ink">{fmtMoney(s.currentCost)}</Td>
                          <Td>
                            <div className="flex items-center justify-end gap-1">
                              <Button
                                size="sm"
                                variant="outline"
                                icon={Square}
                                title="End session"
                                onClick={() => openEnd(s)}
                              >
                                End
                              </Button>
                              <Button
                                size="sm"
                                variant="ghost"
                                icon={paused ? Play : Pause}
                                title={paused ? 'Resume session' : 'Pause session'}
                                loading={busy === `pause:${s.id}`}
                                onClick={() => void togglePause(s)}
                              />
                              <Button
                                size="sm"
                                variant="ghost"
                                icon={Timer}
                                title="Extend time"
                                onClick={() => openExtend(s)}
                              />
                              <Button
                                size="sm"
                                variant="ghost"
                                icon={XCircle}
                                title="Cancel session"
                                className="hover:bg-critical/15 hover:text-[#ff8f8f]"
                                onClick={() => setCancelTarget(s)}
                              />
                            </div>
                          </Td>
                        </motion.tr>
                      );
                    })}
                  </AnimatePresence>
                </tbody>
              </Table>
            </div>
          )}
        </Card>
      </motion.div>

      {/* ---------- History ---------- */}
      <motion.div
        initial={{ opacity: 0, y: 8 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.25, delay: 0.05, ease: 'easeOut' }}
        className="mt-6"
      >
        <Card>
          <CardHeader
            title="History"
            sub={total > 0 ? `Showing ${from}–${to} of ${total}` : 'Past sessions'}
            action={
              <div className="flex items-center gap-1.5">
                <Button
                  size="sm"
                  variant="outline"
                  icon={ChevronLeft}
                  disabled={historyPage === 0 || historyLoading}
                  onClick={() => setHistoryPage((p) => Math.max(0, p - 1))}
                >
                  Prev
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={historyLoading || (historyPage + 1) * TAKE >= total}
                  onClick={() => setHistoryPage((p) => p + 1)}
                >
                  Next
                  <ChevronRight size={13} />
                </Button>
              </div>
            }
          />
          {historyLoading ? (
            <SkeletonRows rows={6} />
          ) : !history || history.rows.length === 0 ? (
            <EmptyState
              icon={HistoryIcon}
              title="No sessions yet"
              sub="Completed and cancelled sessions will appear here."
            />
          ) : (
            <div className="p-4 pt-2">
              <Table>
                <thead>
                  <tr>
                    <Th>Computer</Th>
                    <Th>Member</Th>
                    <Th>Staff</Th>
                    <Th>Mode</Th>
                    <Th>Status</Th>
                    <Th>Started → Ended</Th>
                    <Th>Duration</Th>
                    <Th>Due</Th>
                    <Th>Paid</Th>
                  </tr>
                </thead>
                <tbody>
                  {history.rows.map((r, i) => (
                    <motion.tr
                      key={r.id}
                      initial={{ opacity: 0, y: 4 }}
                      animate={{ opacity: 1, y: 0 }}
                      transition={{ duration: 0.2, delay: i * 0.03 }}
                    >
                      <Td className="font-medium text-ink">{r.computerName}</Td>
                      <Td>{r.memberName ?? <span className="text-muted">Guest</span>}</Td>
                      <Td>{r.staffName}</Td>
                      <Td>
                        <Badge tone={MODE_META[r.mode].tone}>{MODE_META[r.mode].label}</Badge>
                      </Td>
                      <Td>
                        <Badge tone={STATUS_TONE[r.status]}>{r.status}</Badge>
                      </Td>
                      <Td>
                        <div className="whitespace-nowrap">{fmtDateTime(r.startedAt)}</div>
                        <div className="whitespace-nowrap text-xs text-muted">
                          {r.endedAt ? `→ ${fmtDateTime(r.endedAt)}` : '→ in progress'}
                        </div>
                      </Td>
                      <Td>
                        {r.endedAt
                          ? fmtDuration(
                              (new Date(r.endedAt).getTime() - new Date(r.startedAt).getTime()) /
                                1000
                            )
                          : '—'}
                      </Td>
                      <Td className="text-ink">{fmtMoney(r.amountDue)}</Td>
                      <Td className="text-ink">{fmtMoney(r.amountPaid)}</Td>
                    </motion.tr>
                  ))}
                </tbody>
              </Table>
            </div>
          )}
        </Card>
      </motion.div>

      {/* ---------- End modal ---------- */}
      <Modal
        open={endTarget !== null}
        onClose={() => setEndTarget(null)}
        title={endTarget ? `End session — ${endTarget.computerName}` : 'End session'}
        footer={
          <>
            <Button variant="ghost" onClick={() => setEndTarget(null)}>
              Keep running
            </Button>
            <Button loading={busy === 'end'} icon={Square} onClick={() => void doEnd()}>
              End session
            </Button>
          </>
        }
      >
        {endTarget && (
          <div className="space-y-3">
            <div className="grid grid-cols-2 gap-3 rounded-xl bg-card-2 p-3 text-sm">
              <div>
                <p className="text-xs text-muted">Customer</p>
                <p className="mt-0.5 font-medium text-ink">{endTarget.memberName ?? 'Guest'}</p>
              </div>
              <div>
                <p className="text-xs text-muted">Mode</p>
                <p className="mt-0.5 font-medium text-ink">{MODE_META[endTarget.mode].label}</p>
              </div>
              <div>
                <p className="text-xs text-muted">Elapsed</p>
                <p className="mt-0.5 font-medium text-ink">{fmtClock(endTarget.elapsedSeconds)}</p>
              </div>
              <div>
                <p className="text-xs text-muted">Cost so far</p>
                <p className="mt-0.5 font-medium text-ink">{fmtMoney(endTarget.currentCost)}</p>
              </div>
            </div>
            {endTarget.mode === 'OPEN_TIME' ? (
              <Field label="Payment method">
                <Select
                  value={endMethod}
                  onChange={(e) => setEndMethod(e.target.value as PaymentMethod)}
                >
                  <option value="CASH">Cash</option>
                  <option value="CARD">Card</option>
                  {endTarget.memberId && <option value="MEMBER_BALANCE">Member balance</option>}
                </Select>
              </Field>
            ) : (
              <p className="text-xs text-muted">
                The final total is settled by the server when the session ends.
              </p>
            )}
          </div>
        )}
      </Modal>

      {/* ---------- Extend modal ---------- */}
      <Modal
        open={extendTarget !== null}
        onClose={() => setExtendTarget(null)}
        title={extendTarget ? `Extend — ${extendTarget.computerName}` : 'Extend session'}
        footer={
          <>
            <Button variant="ghost" onClick={() => setExtendTarget(null)}>
              Cancel
            </Button>
            <Button loading={busy === 'extend'} icon={Timer} onClick={() => void doExtend()}>
              Extend
            </Button>
          </>
        }
      >
        {extendTarget && (
          <div className="space-y-3">
            <Field label="Add minutes">
              <Input
                type="number"
                min={1}
                step={5}
                value={extendMinutes}
                onChange={(e) => setExtendMinutes(e.target.value)}
                autoFocus
              />
            </Field>
            <div className="flex flex-wrap gap-1.5">
              {[15, 30, 60, 120].map((m) => (
                <Button
                  key={m}
                  size="sm"
                  variant={extendMinutes === String(m) ? 'primary' : 'outline'}
                  onClick={() => setExtendMinutes(String(m))}
                >
                  +{m}m
                </Button>
              ))}
            </div>
            <Field label="Payment method">
              <Select
                value={extendMethod}
                onChange={(e) => setExtendMethod(e.target.value as PaymentMethod)}
              >
                <option value="CASH">Cash</option>
                <option value="CARD">Card</option>
                {extendTarget.memberId && <option value="MEMBER_BALANCE">Member balance</option>}
              </Select>
            </Field>
          </div>
        )}
      </Modal>

      {/* ---------- Cancel confirm ---------- */}
      <Modal
        open={cancelTarget !== null}
        onClose={() => setCancelTarget(null)}
        title="Cancel session?"
        footer={
          <>
            <Button variant="ghost" onClick={() => setCancelTarget(null)}>
              Keep session
            </Button>
            <Button
              variant="danger"
              icon={XCircle}
              loading={busy === 'cancel'}
              onClick={() => void doCancel()}
            >
              Cancel session
            </Button>
          </>
        }
      >
        {cancelTarget && (
          <p className="text-sm text-ink-2">
            This will cancel the running session on{' '}
            <span className="font-semibold text-ink">{cancelTarget.computerName}</span>
            {cancelTarget.memberName ? (
              <>
                {' '}
                for <span className="font-semibold text-ink">{cancelTarget.memberName}</span>
              </>
            ) : null}{' '}
            without charging. This cannot be undone.
          </p>
        )}
      </Modal>
    </>
  );
}
