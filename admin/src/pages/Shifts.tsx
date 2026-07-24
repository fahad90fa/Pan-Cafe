import { AnimatePresence, motion } from 'framer-motion';
import {
  Banknote,
  CreditCard,
  DoorClosed,
  DoorOpen,
  History,
  ReceiptText,
  Wallet,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { EV_SESSION_ENDED, EV_SESSION_STARTED } from '@pancafe/shared';
import type { PaymentMethod, ShiftDTO } from '@pancafe/shared';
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
  SkeletonRows,
  Table,
  Td,
  Th,
  cn,
} from '../components/ui';
import { fmtDateTime, fmtMoney, fmtTime } from '../lib/format';
import { useAuth } from '../store/auth';
import { toast } from '../store/toasts';

/* ---------- API shapes ---------- */

interface CurrentShiftResp {
  shift: ShiftDTO;
  byMethod: Record<PaymentMethod, number>;
}

interface CloseSummary {
  openingCash: number;
  cashPayments: number;
  cardPayments: number;
  memberBalancePayments: number;
  expectedCash: number;
  closingCash: number;
  difference: number;
}

interface ShiftPayment {
  id: string;
  amount: number;
  method: PaymentMethod;
  note: string | null;
  createdAt: string;
}

interface ShiftSummaryResp {
  shift: ShiftDTO;
  byMethod: Record<PaymentMethod, number>;
  payments: ShiftPayment[];
}

/* ---------- helpers ---------- */

function errMsg(e: unknown): string | undefined {
  return e instanceof Error ? e.message : undefined;
}

/** "250.50" (major units) -> 25050 minor units, or null when not a number. */
function parseMajor(v: string): number | null {
  const n = parseFloat(v);
  if (!Number.isFinite(n)) return null;
  return Math.round(n * 100);
}

function shiftDiff(s: ShiftDTO): number | null {
  return s.closingCash !== null && s.expectedCash !== null ? s.closingCash - s.expectedCash : null;
}

const METHOD_LABEL: Record<PaymentMethod, string> = {
  CASH: 'Cash',
  CARD: 'Card',
  MEMBER_BALANCE: 'Member',
};

const METHOD_TONE: Record<PaymentMethod, 'good' | 'info' | 'accent'> = {
  CASH: 'good',
  CARD: 'info',
  MEMBER_BALANCE: 'accent',
};

/** Signed money, green when zero/positive, red when negative. */
function Diff({ value, className }: { value: number; className?: string }) {
  return (
    <span
      className={cn(
        'font-semibold tabular-nums',
        value < 0 ? 'text-[#ff8f8f]' : 'text-[#4ade80]',
        className
      )}
    >
      {value > 0 ? '+' : ''}
      {fmtMoney(value)}
    </span>
  );
}

function MoneyTile({
  label,
  value,
  icon: Icon,
  accent = false,
}: {
  label: string;
  value: number;
  icon?: typeof Banknote;
  accent?: boolean;
}) {
  return (
    <div
      className={cn(
        'rounded-xl border p-3',
        accent ? 'border-accent/30 bg-accent/10' : 'border-line bg-card-2'
      )}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="text-[10px] font-medium uppercase tracking-wider text-muted">{label}</span>
        {Icon && <Icon size={14} className={accent ? 'text-accent' : 'text-muted'} />}
      </div>
      <p className={cn('mt-1.5 text-lg font-bold tabular-nums', accent ? 'text-accent' : 'text-ink')}>
        {fmtMoney(value)}
      </p>
    </div>
  );
}

function SummaryRow({
  label,
  strong = false,
  children,
}: {
  label: string;
  strong?: boolean;
  children: ReactNode;
}) {
  return (
    <div className="flex items-center justify-between gap-3 border-b border-line/50 px-4 py-2.5 last:border-b-0">
      <span className={cn('text-xs', strong ? 'font-semibold text-ink' : 'text-muted')}>{label}</span>
      <span className={cn('text-sm tabular-nums', strong ? 'font-bold text-ink' : 'font-medium text-ink-2')}>
        {children}
      </span>
    </div>
  );
}

/* ---------- page ---------- */

export default function Shifts() {
  const isAdmin = useAuth((s) => s.staff?.role === 'ADMIN');

  const [current, setCurrent] = useState<CurrentShiftResp | null>(null);
  const [currentLoading, setCurrentLoading] = useState(true);
  const currentSeq = useRef(0);

  const [past, setPast] = useState<ShiftDTO[] | null>(null);
  const [pastLoading, setPastLoading] = useState(true);
  const pastSeq = useRef(0);

  const [openModal, setOpenModal] = useState(false);
  const [openingCash, setOpeningCash] = useState('');

  const [closeModal, setCloseModal] = useState(false);
  const [closingCash, setClosingCash] = useState('');
  const [closeNotes, setCloseNotes] = useState('');
  const [closeResult, setCloseResult] = useState<CloseSummary | null>(null);

  const [busy, setBusy] = useState<'open' | 'close' | null>(null);

  const [drawerShift, setDrawerShift] = useState<ShiftDTO | null>(null);
  const [drawerData, setDrawerData] = useState<ShiftSummaryResp | null>(null);
  const [drawerLoading, setDrawerLoading] = useState(false);
  const drawerSeq = useRef(0);

  /* ---------- data ---------- */

  const loadCurrent = useCallback(async (silent = false) => {
    const seq = ++currentSeq.current;
    if (!silent) setCurrentLoading(true);
    try {
      const data = await api.get<CurrentShiftResp | null>('/shifts/current');
      if (currentSeq.current === seq) setCurrent(data);
    } catch (e) {
      if (currentSeq.current === seq) toast('error', 'Failed to load current shift', errMsg(e));
    } finally {
      if (currentSeq.current === seq && !silent) setCurrentLoading(false);
    }
  }, []);

  const loadPast = useCallback(
    async (silent = false) => {
      if (!isAdmin) {
        setPastLoading(false);
        return;
      }
      const seq = ++pastSeq.current;
      if (!silent) setPastLoading(true);
      try {
        const data = await api.get<{ rows: ShiftDTO[]; total: number }>('/shifts?take=20');
        if (pastSeq.current === seq) setPast(data.rows);
      } catch (e) {
        if (pastSeq.current === seq) toast('error', 'Failed to load past shifts', errMsg(e));
      } finally {
        if (pastSeq.current === seq && !silent) setPastLoading(false);
      }
    },
    [isAdmin]
  );

  useEffect(() => {
    void loadCurrent();
  }, [loadCurrent]);

  useEffect(() => {
    void loadPast();
  }, [loadPast]);

  // keep "live totals" fresh: payments land when sessions end / orders happen
  useEffect(() => {
    const offStart = onSocket(EV_SESSION_STARTED, () => void loadCurrent(true));
    const offEnd = onSocket(EV_SESSION_ENDED, () => void loadCurrent(true));
    const timer = setInterval(() => void loadCurrent(true), 30_000);
    return () => {
      offStart();
      offEnd();
      clearInterval(timer);
    };
  }, [loadCurrent]);

  /* ---------- mutations ---------- */

  const doOpen = async () => {
    const minor = parseMajor(openingCash);
    if (minor === null || minor < 0) {
      toast('error', 'Enter a valid opening cash amount');
      return;
    }
    setBusy('open');
    try {
      await api.post('/shifts/open', { openingCash: minor });
      toast('success', 'Shift opened', `Opening cash ${fmtMoney(minor)}`);
      setOpenModal(false);
      setOpeningCash('');
      await Promise.all([loadCurrent(true), loadPast(true)]);
    } catch (e) {
      toast('error', 'Failed to open shift', errMsg(e));
    } finally {
      setBusy(null);
    }
  };

  const doClose = async () => {
    const minor = parseMajor(closingCash);
    if (minor === null || minor < 0) {
      toast('error', 'Enter the counted closing cash');
      return;
    }
    const notes = closeNotes.trim();
    setBusy('close');
    try {
      const res = await api.post<{ shift: ShiftDTO; summary: CloseSummary }>('/shifts/close', {
        closingCash: minor,
        ...(notes ? { notes } : {}),
      });
      setCloseModal(false);
      setClosingCash('');
      setCloseNotes('');
      setCloseResult(res.summary);
      toast(
        res.summary.difference < 0 ? 'warning' : 'success',
        'Shift closed',
        res.summary.difference === 0
          ? 'Drawer balanced exactly'
          : `Cash difference ${fmtMoney(res.summary.difference)}`
      );
      await Promise.all([loadCurrent(true), loadPast(true)]);
    } catch (e) {
      toast('error', 'Failed to close shift', errMsg(e));
    } finally {
      setBusy(null);
    }
  };

  /* ---------- drawer ---------- */

  const openDrawer = (s: ShiftDTO) => {
    setDrawerShift(s);
    setDrawerData(null);
    const seq = ++drawerSeq.current;
    setDrawerLoading(true);
    void (async () => {
      try {
        const data = await api.get<ShiftSummaryResp>(`/shifts/${s.id}/summary`);
        if (drawerSeq.current === seq) setDrawerData(data);
      } catch (e) {
        if (drawerSeq.current === seq) {
          toast('error', 'Failed to load shift summary', errMsg(e));
          setDrawerShift(null);
        }
      } finally {
        if (drawerSeq.current === seq) setDrawerLoading(false);
      }
    })();
  };

  /* ---------- derived ---------- */

  const expectedCash = current ? current.shift.openingCash + current.byMethod.CASH : 0;
  const closingMinor = parseMajor(closingCash);
  const drawerDiff = drawerData ? shiftDiff(drawerData.shift) : null;

  /* ---------- render ---------- */

  return (
    <>
      <PageHeader title="Shifts" sub="Cash drawer sessions — open, reconcile and close" />

      {/* ---------- current shift ---------- */}
      <motion.div
        initial={{ opacity: 0, y: 8 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.25, ease: 'easeOut' }}
      >
        <Card glow={current !== null}>
          {currentLoading ? (
            <SkeletonRows rows={3} />
          ) : current === null ? (
            <EmptyState
              icon={Wallet}
              title="No open shift"
              sub="Count the cash drawer and open a shift to start taking payments under your name."
              action={
                <Button icon={DoorOpen} onClick={() => setOpenModal(true)}>
                  Open shift
                </Button>
              }
            />
          ) : (
            <>
              <CardHeader
                title={
                  <span className="flex items-center gap-2">
                    Current shift
                    <Badge tone="good">
                      <span className="relative flex h-1.5 w-1.5">
                        <span className="absolute h-full w-full animate-ping rounded-full bg-good opacity-60" />
                        <span className="relative h-1.5 w-1.5 rounded-full bg-good" />
                      </span>
                      Open
                    </Badge>
                  </span>
                }
                sub={`${current.shift.staffName} — opened ${fmtDateTime(current.shift.openedAt)}`}
                action={
                  <Button
                    icon={DoorClosed}
                    onClick={() => {
                      setClosingCash('');
                      setCloseNotes('');
                      setCloseModal(true);
                    }}
                  >
                    Close shift
                  </Button>
                }
              />
              <div className="grid grid-cols-2 gap-3 p-4 pt-2 sm:grid-cols-3 xl:grid-cols-5">
                <MoneyTile label="Opening cash" value={current.shift.openingCash} icon={Wallet} />
                <MoneyTile label="Cash payments" value={current.byMethod.CASH} icon={Banknote} />
                <MoneyTile label="Card payments" value={current.byMethod.CARD} icon={CreditCard} />
                <MoneyTile
                  label="Member balance"
                  value={current.byMethod.MEMBER_BALANCE}
                  icon={ReceiptText}
                />
                <MoneyTile label="Expected cash" value={expectedCash} icon={Banknote} accent />
              </div>
            </>
          )}
        </Card>
      </motion.div>

      {/* ---------- past shifts (admin) ---------- */}
      {isAdmin && (
        <motion.div
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.25, delay: 0.05, ease: 'easeOut' }}
          className="mt-6"
        >
          <Card>
            <CardHeader title="Past shifts" sub="Latest 20 shifts — click a row for the full summary" />
            {pastLoading ? (
              <SkeletonRows rows={6} />
            ) : !past || past.length === 0 ? (
              <EmptyState
                icon={History}
                title="No shifts yet"
                sub="Closed and open shifts will appear here once staff start working."
              />
            ) : (
              <div className="p-4 pt-2">
                <Table>
                  <thead>
                    <tr>
                      <Th>Staff</Th>
                      <Th>Opened → Closed</Th>
                      <Th className="text-right">Opening</Th>
                      <Th className="text-right">Expected</Th>
                      <Th className="text-right">Closing</Th>
                      <Th className="text-right">Difference</Th>
                      <Th>Notes</Th>
                    </tr>
                  </thead>
                  <tbody>
                    <AnimatePresence initial={false}>
                      {past.map((s, i) => {
                        const diff = shiftDiff(s);
                        return (
                          <motion.tr
                            key={s.id}
                            initial={{ opacity: 0, y: 4 }}
                            animate={{
                              opacity: 1,
                              y: 0,
                              transition: { duration: 0.2, delay: i * 0.03, ease: 'easeOut' },
                            }}
                            exit={{ opacity: 0, transition: { duration: 0.12 } }}
                            onClick={() => openDrawer(s)}
                            className="cursor-pointer transition-colors hover:bg-card-2"
                          >
                            <Td className="font-medium text-ink">{s.staffName}</Td>
                            <Td className="whitespace-nowrap text-xs">
                              {fmtDateTime(s.openedAt)}
                              <span className="mx-1.5 text-muted">→</span>
                              {s.closedAt ? (
                                fmtDateTime(s.closedAt)
                              ) : (
                                <Badge tone="good">Open</Badge>
                              )}
                            </Td>
                            <Td className="text-right tabular-nums">{fmtMoney(s.openingCash)}</Td>
                            <Td className="text-right tabular-nums">
                              {s.expectedCash !== null ? fmtMoney(s.expectedCash) : '—'}
                            </Td>
                            <Td className="text-right tabular-nums">
                              {s.closingCash !== null ? fmtMoney(s.closingCash) : '—'}
                            </Td>
                            <Td className="text-right">
                              {diff !== null ? <Diff value={diff} /> : <span className="text-muted">—</span>}
                            </Td>
                            <Td>
                              <span className="block max-w-[14rem] truncate text-xs" title={s.notes ?? undefined}>
                                {s.notes ?? <span className="text-muted">—</span>}
                              </span>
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
      )}

      {/* ---------- open shift modal ---------- */}
      <Modal
        open={openModal}
        onClose={() => setOpenModal(false)}
        title="Open shift"
        footer={
          <>
            <Button variant="ghost" onClick={() => setOpenModal(false)}>
              Cancel
            </Button>
            <Button icon={DoorOpen} loading={busy === 'open'} onClick={() => void doOpen()}>
              Open shift
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <Field label="Opening cash in drawer *">
            <Input
              type="number"
              min={0}
              step={0.01}
              autoFocus
              placeholder="0.00"
              value={openingCash}
              onChange={(e) => setOpeningCash(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && void doOpen()}
            />
          </Field>
          <p className="text-xs text-muted">
            Count the physical cash in the drawer before opening. It becomes the baseline for the
            end-of-shift reconciliation.
          </p>
        </div>
      </Modal>

      {/* ---------- close shift modal ---------- */}
      <Modal
        open={closeModal}
        onClose={() => setCloseModal(false)}
        title="Close shift"
        footer={
          <>
            <Button variant="ghost" onClick={() => setCloseModal(false)}>
              Cancel
            </Button>
            <Button icon={DoorClosed} loading={busy === 'close'} onClick={() => void doClose()}>
              Close shift
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <div className="rounded-xl border border-accent/30 bg-accent/10 px-3.5 py-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-ink-2">Expected cash in drawer</span>
              <span className="text-base font-bold tabular-nums text-accent">{fmtMoney(expectedCash)}</span>
            </div>
            {current && (
              <p className="mt-1 text-[11px] text-muted">
                Opening {fmtMoney(current.shift.openingCash)} + cash payments{' '}
                {fmtMoney(current.byMethod.CASH)}
              </p>
            )}
          </div>

          <Field label="Counted closing cash *">
            <Input
              type="number"
              min={0}
              step={0.01}
              autoFocus
              placeholder="0.00"
              value={closingCash}
              onChange={(e) => setClosingCash(e.target.value)}
            />
          </Field>

          {closingMinor !== null && closingMinor >= 0 && (
            <div className="flex items-center justify-between rounded-xl border border-line bg-card-2 px-3.5 py-2.5">
              <span className="text-xs text-muted">Difference vs expected</span>
              <Diff value={closingMinor - expectedCash} />
            </div>
          )}

          <Field label="Notes">
            <Input
              placeholder="Anything worth mentioning about this shift"
              value={closeNotes}
              onChange={(e) => setCloseNotes(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && void doClose()}
            />
          </Field>
        </div>
      </Modal>

      {/* ---------- close result modal ---------- */}
      <Modal
        open={closeResult !== null}
        onClose={() => setCloseResult(null)}
        title="Shift closed — summary"
        footer={<Button onClick={() => setCloseResult(null)}>Done</Button>}
      >
        {closeResult && (
          <>
            <div className="overflow-hidden rounded-xl border border-line">
              <SummaryRow label="Opening cash">{fmtMoney(closeResult.openingCash)}</SummaryRow>
              <SummaryRow label="Cash payments">{fmtMoney(closeResult.cashPayments)}</SummaryRow>
              <SummaryRow label="Card payments">{fmtMoney(closeResult.cardPayments)}</SummaryRow>
              <SummaryRow label="Member balance payments">
                {fmtMoney(closeResult.memberBalancePayments)}
              </SummaryRow>
              <SummaryRow label="Expected cash" strong>
                {fmtMoney(closeResult.expectedCash)}
              </SummaryRow>
              <SummaryRow label="Counted closing cash" strong>
                {fmtMoney(closeResult.closingCash)}
              </SummaryRow>
              <div
                className={cn(
                  'flex items-center justify-between gap-3 px-4 py-3',
                  closeResult.difference < 0 ? 'bg-critical/10' : 'bg-good/10'
                )}
              >
                <span className="text-xs font-semibold text-ink">Difference</span>
                <Diff value={closeResult.difference} className="text-base" />
              </div>
            </div>
            <p className="mt-3 text-xs text-muted">
              {closeResult.difference < 0
                ? 'The drawer is short of the expected amount — double-check payments and note the discrepancy.'
                : closeResult.difference === 0
                  ? 'Perfect balance — the drawer matches the expected amount exactly.'
                  : 'The drawer holds more than expected.'}
            </p>
          </>
        )}
      </Modal>

      {/* ---------- shift summary drawer ---------- */}
      <AnimatePresence>
        {drawerShift && (
          <>
            <motion.div
              key="shift-drawer-backdrop"
              className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.18 }}
              onClick={() => setDrawerShift(null)}
            />
            <motion.aside
              key="shift-drawer-panel"
              initial={{ x: '100%' }}
              animate={{ x: 0 }}
              exit={{ x: '100%' }}
              transition={{ duration: 0.22, ease: 'easeOut' }}
              className="fixed inset-y-0 right-0 z-50 flex w-full max-w-md flex-col border-l border-line bg-card shadow-glow"
            >
              <div className="flex items-center justify-between border-b border-line px-5 py-4">
                <div>
                  <h3 className="text-sm font-semibold text-ink">Shift summary</h3>
                  <p className="mt-0.5 text-xs text-muted">
                    {drawerShift.staffName} — {fmtDateTime(drawerShift.openedAt)}
                  </p>
                </div>
                <button
                  onClick={() => setDrawerShift(null)}
                  className="rounded-lg p-1 text-muted hover:bg-card-2 hover:text-ink"
                >
                  <X size={16} />
                </button>
              </div>

              <div className="flex-1 overflow-y-auto p-5">
                {drawerLoading || !drawerData ? (
                  <SkeletonRows rows={7} className="p-0" />
                ) : (
                  <div className="space-y-5">
                    {/* status + times */}
                    <div className="flex flex-wrap items-center gap-2 text-xs text-ink-2">
                      {drawerData.shift.closedAt ? (
                        <Badge tone="neutral">Closed</Badge>
                      ) : (
                        <Badge tone="good">Open</Badge>
                      )}
                      <span>
                        {fmtDateTime(drawerData.shift.openedAt)}
                        <span className="mx-1.5 text-muted">→</span>
                        {drawerData.shift.closedAt ? fmtDateTime(drawerData.shift.closedAt) : 'ongoing'}
                      </span>
                    </div>

                    {/* by-method figures */}
                    <div className="grid grid-cols-3 gap-3">
                      <MoneyTile label="Cash" value={drawerData.byMethod.CASH} icon={Banknote} />
                      <MoneyTile label="Card" value={drawerData.byMethod.CARD} icon={CreditCard} />
                      <MoneyTile
                        label="Member"
                        value={drawerData.byMethod.MEMBER_BALANCE}
                        icon={Wallet}
                      />
                    </div>

                    {/* cash reconciliation */}
                    <div className="overflow-hidden rounded-xl border border-line">
                      <SummaryRow label="Opening cash">{fmtMoney(drawerData.shift.openingCash)}</SummaryRow>
                      <SummaryRow label="Expected cash">
                        {drawerData.shift.expectedCash !== null
                          ? fmtMoney(drawerData.shift.expectedCash)
                          : fmtMoney(drawerData.shift.openingCash + drawerData.byMethod.CASH)}
                      </SummaryRow>
                      <SummaryRow label="Closing cash">
                        {drawerData.shift.closingCash !== null
                          ? fmtMoney(drawerData.shift.closingCash)
                          : '—'}
                      </SummaryRow>
                      <SummaryRow label="Difference" strong>
                        {drawerDiff !== null ? (
                          <Diff value={drawerDiff} />
                        ) : (
                          <span className="text-muted">shift still open</span>
                        )}
                      </SummaryRow>
                    </div>

                    {drawerData.shift.notes && (
                      <div className="rounded-xl border border-line bg-card-2 px-3.5 py-2.5">
                        <p className="text-[10px] font-medium uppercase tracking-wider text-muted">Notes</p>
                        <p className="mt-1 text-xs leading-relaxed text-ink-2">{drawerData.shift.notes}</p>
                      </div>
                    )}

                    {/* payments */}
                    <div>
                      <h4 className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-muted">
                        Recent payments
                      </h4>
                      {drawerData.payments.length === 0 ? (
                        <EmptyState
                          icon={ReceiptText}
                          title="No payments"
                          sub="No payments were recorded on this shift."
                        />
                      ) : (
                        <Table>
                          <thead>
                            <tr>
                              <Th>Time</Th>
                              <Th>Method</Th>
                              <Th className="text-right">Amount</Th>
                              <Th>Note</Th>
                            </tr>
                          </thead>
                          <tbody>
                            {drawerData.payments.map((p) => (
                              <tr key={p.id}>
                                <Td className="whitespace-nowrap text-xs">{fmtTime(p.createdAt)}</Td>
                                <Td>
                                  <Badge tone={METHOD_TONE[p.method]}>{METHOD_LABEL[p.method]}</Badge>
                                </Td>
                                <Td className="text-right tabular-nums font-medium text-ink">
                                  {fmtMoney(p.amount)}
                                </Td>
                                <Td>
                                  <span
                                    className="block max-w-[9rem] truncate text-xs"
                                    title={p.note ?? undefined}
                                  >
                                    {p.note ?? <span className="text-muted">—</span>}
                                  </span>
                                </Td>
                              </tr>
                            ))}
                          </tbody>
                        </Table>
                      )}
                    </div>
                  </div>
                )}
              </div>
            </motion.aside>
          </>
        )}
      </AnimatePresence>
    </>
  );
}
