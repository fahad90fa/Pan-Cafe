import { AnimatePresence, motion } from 'framer-motion';
import {
  Mail,
  Pencil,
  Phone,
  ReceiptText,
  Search,
  SlidersHorizontal,
  UserPlus,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { MemberDTO, MemberTxType } from '@pancafe/shared';
import { api } from '../api/client';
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
import { fmtDate, fmtDateTime, fmtMoney } from '../lib/format';
import { useAuth } from '../store/auth';
import { toast } from '../store/toasts';

interface MemberTx {
  id: string;
  type: MemberTxType;
  amount: number;
  note: string | null;
  createdAt: string;
}

interface MemberDetail extends MemberDTO {
  transactions: MemberTx[];
}

const TX_META: Record<MemberTxType, { label: string; tone: 'good' | 'neutral' | 'warning' | 'info' }> = {
  TOPUP: { label: 'Top-up', tone: 'good' },
  SPEND: { label: 'Spend', tone: 'neutral' },
  ADJUST: { label: 'Adjust', tone: 'warning' },
  REFUND: { label: 'Refund', tone: 'info' },
};

function errMsg(e: unknown): string | undefined {
  return e instanceof Error ? e.message : undefined;
}

function parseMajor(v: string): number | null {
  const n = parseFloat(v);
  if (!Number.isFinite(n)) return null;
  return Math.round(n * 100);
}

function SignedAmount({ amount }: { amount: number }) {
  return (
    <span
      className={cn(
        'font-mono text-sm font-semibold tabular-nums',
        amount >= 0 ? 'text-[#4ade80]' : 'text-[#ff8f8f]'
      )}
    >
      {amount >= 0 ? '+' : '-'}
      {fmtMoney(Math.abs(amount))}
    </span>
  );
}

const EMPTY_CREATE = { code: '', fullName: '', phone: '', email: '', notes: '' };
const EMPTY_EDIT = { fullName: '', phone: '', email: '', notes: '', active: true };

export default function Members() {
  const isAdmin = useAuth((s) => s.staff?.role === 'ADMIN');

  /* ---------- list ---------- */
  const [query, setQuery] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [members, setMembers] = useState<MemberDTO[] | null>(null);
  const [listLoading, setListLoading] = useState(true);
  const listSeq = useRef(0);

  /* ---------- detail ---------- */
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<MemberDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const detailSeq = useRef(0);

  /* ---------- modals ---------- */
  const [busy, setBusy] = useState<string | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [createForm, setCreateForm] = useState(EMPTY_CREATE);
  const [topupOpen, setTopupOpen] = useState(false);
  const [topupAmount, setTopupAmount] = useState('');
  const [topupMethod, setTopupMethod] = useState<'CASH' | 'CARD'>('CASH');
  const [adjustOpen, setAdjustOpen] = useState(false);
  const [adjustAmount, setAdjustAmount] = useState('');
  const [adjustNote, setAdjustNote] = useState('');
  const [editOpen, setEditOpen] = useState(false);
  const [editForm, setEditForm] = useState(EMPTY_EDIT);

  /* ---------- loading ---------- */

  useEffect(() => {
    const t = window.setTimeout(() => setDebouncedQuery(query.trim()), 300);
    return () => window.clearTimeout(t);
  }, [query]);

  const loadList = useCallback(async (q: string, silent = false) => {
    const seq = ++listSeq.current;
    if (!silent) setListLoading(true);
    try {
      const rows = await api.get<MemberDTO[]>(`/members?q=${encodeURIComponent(q)}`);
      if (listSeq.current === seq) setMembers(rows);
    } catch (e) {
      if (listSeq.current === seq) toast('error', 'Failed to load members', errMsg(e));
    } finally {
      if (listSeq.current === seq && !silent) setListLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadList(debouncedQuery);
  }, [debouncedQuery, loadList]);

  const loadDetail = useCallback(async (id: string, silent = false) => {
    const seq = ++detailSeq.current;
    if (!silent) {
      setDetailLoading(true);
      setDetail(null);
    }
    try {
      const data = await api.get<MemberDetail>(`/members/${id}`);
      if (detailSeq.current === seq) setDetail(data);
    } catch (e) {
      if (detailSeq.current === seq) toast('error', 'Failed to load member', errMsg(e));
    } finally {
      if (detailSeq.current === seq && !silent) setDetailLoading(false);
    }
  }, []);

  useEffect(() => {
    if (selectedId) {
      void loadDetail(selectedId);
    } else {
      detailSeq.current++;
      setDetail(null);
      setDetailLoading(false);
    }
  }, [selectedId, loadDetail]);

  const refreshAfterMutation = useCallback(
    async (id: string) => {
      await Promise.all([loadDetail(id, true), loadList(debouncedQuery, true)]);
    },
    [loadDetail, loadList, debouncedQuery]
  );

  /* ---------- mutations ---------- */

  const doCreate = async () => {
    const fullName = createForm.fullName.trim();
    if (!fullName) {
      toast('error', 'Full name is required');
      return;
    }
    setBusy('create');
    try {
      const body: Record<string, string> = { fullName };
      if (createForm.code.trim()) body.code = createForm.code.trim();
      if (createForm.phone.trim()) body.phone = createForm.phone.trim();
      if (createForm.email.trim()) body.email = createForm.email.trim();
      if (createForm.notes.trim()) body.notes = createForm.notes.trim();
      const created = await api.post<MemberDTO>('/members', body);
      toast('success', 'Member created', `${created.fullName} · ${created.code}`);
      setCreateOpen(false);
      setCreateForm(EMPTY_CREATE);
      setSelectedId(created.id);
      await loadList(debouncedQuery, true);
    } catch (e) {
      toast('error', 'Failed to create member', errMsg(e));
    } finally {
      setBusy(null);
    }
  };

  const doTopup = async () => {
    if (!detail) return;
    const minor = parseMajor(topupAmount);
    if (minor === null || minor <= 0) {
      toast('error', 'Enter a valid top-up amount');
      return;
    }
    setBusy('topup');
    try {
      await api.post(`/members/${detail.id}/topup`, { amount: minor, method: topupMethod });
      toast('success', 'Balance topped up', `${detail.fullName} +${fmtMoney(minor)} (${topupMethod})`);
      setTopupOpen(false);
      setTopupAmount('');
      await refreshAfterMutation(detail.id);
    } catch (e) {
      toast('error', 'Top-up failed', errMsg(e));
    } finally {
      setBusy(null);
    }
  };

  const doAdjust = async () => {
    if (!detail) return;
    const minor = parseMajor(adjustAmount);
    const note = adjustNote.trim();
    if (minor === null || minor === 0) {
      toast('error', 'Enter a non-zero signed amount');
      return;
    }
    if (!note) {
      toast('error', 'A note explaining the adjustment is required');
      return;
    }
    setBusy('adjust');
    try {
      await api.post(`/members/${detail.id}/adjust`, { amount: minor, note });
      toast(
        'success',
        'Balance adjusted',
        `${detail.fullName} ${minor > 0 ? '+' : '-'}${fmtMoney(Math.abs(minor))}`
      );
      setAdjustOpen(false);
      setAdjustAmount('');
      setAdjustNote('');
      await refreshAfterMutation(detail.id);
    } catch (e) {
      toast('error', 'Adjustment failed', errMsg(e));
    } finally {
      setBusy(null);
    }
  };

  const openEdit = () => {
    if (!detail) return;
    setEditForm({
      fullName: detail.fullName,
      phone: detail.phone ?? '',
      email: detail.email ?? '',
      notes: detail.notes ?? '',
      active: detail.active,
    });
    setEditOpen(true);
  };

  const doEdit = async () => {
    if (!detail) return;
    const fullName = editForm.fullName.trim();
    if (!fullName) {
      toast('error', 'Full name is required');
      return;
    }
    setBusy('edit');
    try {
      await api.patch(`/members/${detail.id}`, {
        fullName,
        phone: editForm.phone.trim() || null,
        email: editForm.email.trim() || null,
        notes: editForm.notes.trim() || null,
        active: editForm.active,
      });
      toast('success', 'Member updated', fullName);
      setEditOpen(false);
      await refreshAfterMutation(detail.id);
    } catch (e) {
      toast('error', 'Failed to update member', errMsg(e));
    } finally {
      setBusy(null);
    }
  };

  /* ---------- render ---------- */

  return (
    <>
      <PageHeader
        title="Members"
        sub="Customer accounts, balances and transaction history"
        actions={
          <Button icon={UserPlus} onClick={() => setCreateOpen(true)}>
            New member
          </Button>
        }
      />

      <div className="grid items-start gap-6 lg:grid-cols-12">
        {/* ---------- list ---------- */}
        <motion.div
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.25, ease: 'easeOut' }}
          className="lg:col-span-5"
        >
          <Card>
            <div className="p-4 pb-3">
              <div className="relative">
                <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
                <Input
                  className="pl-9"
                  placeholder="Search by code, name or phone…"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                />
              </div>
            </div>
            {listLoading ? (
              <SkeletonRows rows={6} />
            ) : !members || members.length === 0 ? (
              <EmptyState
                icon={Users}
                title={debouncedQuery ? 'No members found' : 'No members yet'}
                sub={
                  debouncedQuery
                    ? 'Try a different code, name or phone number.'
                    : 'Create the first member to start tracking balances.'
                }
                action={
                  !debouncedQuery ? (
                    <Button size="sm" icon={UserPlus} onClick={() => setCreateOpen(true)}>
                      New member
                    </Button>
                  ) : undefined
                }
              />
            ) : (
              <div className="p-4 pt-1">
                <Table>
                  <thead>
                    <tr>
                      <Th>Code</Th>
                      <Th>Name</Th>
                      <Th>Phone</Th>
                      <Th>Balance</Th>
                      <Th>Status</Th>
                    </tr>
                  </thead>
                  <tbody>
                    <AnimatePresence initial={false}>
                      {members.map((m, i) => (
                        <motion.tr
                          key={m.id}
                          initial={{ opacity: 0, y: 4 }}
                          animate={{ opacity: 1, y: 0, transition: { duration: 0.2, delay: i * 0.03 } }}
                          exit={{ opacity: 0, transition: { duration: 0.12 } }}
                          onClick={() => setSelectedId(m.id)}
                          className={cn(
                            'cursor-pointer transition-colors hover:bg-card-2',
                            selectedId === m.id && 'bg-accent/10'
                          )}
                        >
                          <Td className="font-mono text-xs text-accent">{m.code}</Td>
                          <Td className="font-medium text-ink">{m.fullName}</Td>
                          <Td>{m.phone ?? <span className="text-muted">—</span>}</Td>
                          <Td className={cn('tabular-nums', m.balance > 0 && 'font-semibold text-[#4ade80]')}>
                            {fmtMoney(m.balance)}
                          </Td>
                          <Td>
                            <Badge tone={m.active ? 'good' : 'neutral'}>
                              {m.active ? 'Active' : 'Inactive'}
                            </Badge>
                          </Td>
                        </motion.tr>
                      ))}
                    </AnimatePresence>
                  </tbody>
                </Table>
              </div>
            )}
          </Card>
        </motion.div>

        {/* ---------- detail drawer ---------- */}
        <div className="lg:col-span-7">
          <AnimatePresence mode="wait">
            {selectedId === null ? (
              <motion.div
                key="none"
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.2, ease: 'easeOut' }}
              >
                <Card>
                  <EmptyState
                    icon={Wallet}
                    title="Select a member"
                    sub="Pick a member from the list to view their balance and transaction history."
                  />
                </Card>
              </motion.div>
            ) : (
              <motion.div
                key={selectedId}
                initial={{ opacity: 0, x: 24 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: 24 }}
                transition={{ duration: 0.22, ease: 'easeOut' }}
                className="space-y-6"
              >
                {detailLoading || !detail ? (
                  <Card>
                    <SkeletonRows rows={7} />
                  </Card>
                ) : (
                  <>
                    <Card glow className="p-5">
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <h2 className="truncate text-lg font-bold text-ink">{detail.fullName}</h2>
                            <Badge tone="accent">{detail.code}</Badge>
                            <Badge tone={detail.active ? 'good' : 'neutral'}>
                              {detail.active ? 'Active' : 'Inactive'}
                            </Badge>
                          </div>
                          <div className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted">
                            {detail.phone && (
                              <span className="inline-flex items-center gap-1">
                                <Phone size={12} /> {detail.phone}
                              </span>
                            )}
                            {detail.email && (
                              <span className="inline-flex items-center gap-1">
                                <Mail size={12} /> {detail.email}
                              </span>
                            )}
                            <span>Member since {fmtDate(detail.createdAt)}</span>
                          </div>
                        </div>
                        <button
                          title="Close"
                          onClick={() => setSelectedId(null)}
                          className="rounded-lg p-1.5 text-muted transition-colors hover:bg-card-2 hover:text-ink"
                        >
                          <X size={16} />
                        </button>
                      </div>

                      <div className="mt-5 flex flex-wrap items-end justify-between gap-4">
                        <div>
                          <p className="text-xs font-medium uppercase tracking-wider text-muted">Balance</p>
                          <p
                            className={cn(
                              'mt-1 text-3xl font-bold tabular-nums',
                              detail.balance > 0 ? 'text-[#4ade80]' : 'text-ink'
                            )}
                          >
                            {fmtMoney(detail.balance)}
                          </p>
                          <p className="mt-1 text-xs text-muted">
                            Total spent {fmtMoney(detail.totalSpent ?? 0)}
                          </p>
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                          <Button
                            icon={Wallet}
                            onClick={() => {
                              setTopupAmount('');
                              setTopupMethod('CASH');
                              setTopupOpen(true);
                            }}
                          >
                            Top-up
                          </Button>
                          {isAdmin && (
                            <Button
                              variant="outline"
                              icon={SlidersHorizontal}
                              onClick={() => {
                                setAdjustAmount('');
                                setAdjustNote('');
                                setAdjustOpen(true);
                              }}
                            >
                              Adjust
                            </Button>
                          )}
                          <Button variant="ghost" icon={Pencil} onClick={openEdit}>
                            Edit
                          </Button>
                        </div>
                      </div>

                      {detail.notes && (
                        <div className="mt-4 rounded-xl bg-card-2 p-3">
                          <p className="text-[11px] font-semibold uppercase tracking-wider text-muted">Notes</p>
                          <p className="mt-1 whitespace-pre-wrap text-sm text-ink-2">{detail.notes}</p>
                        </div>
                      )}
                    </Card>

                    <Card>
                      <CardHeader
                        title="Transactions"
                        sub={`Latest ${detail.transactions.length} balance movement${
                          detail.transactions.length === 1 ? '' : 's'
                        }`}
                      />
                      {detail.transactions.length === 0 ? (
                        <EmptyState
                          icon={ReceiptText}
                          title="No transactions yet"
                          sub="Top-ups, spends and adjustments will appear here."
                        />
                      ) : (
                        <div className="space-y-1.5 p-4 pt-2">
                          <AnimatePresence initial={false}>
                            {detail.transactions.map((tx, i) => (
                              <motion.div
                                key={tx.id}
                                initial={{ opacity: 0, y: 4 }}
                                animate={{
                                  opacity: 1,
                                  y: 0,
                                  transition: { duration: 0.2, delay: i * 0.03 },
                                }}
                                exit={{ opacity: 0, transition: { duration: 0.12 } }}
                                className="flex items-center gap-3 rounded-xl border border-line/60 bg-card-2/50 px-3 py-2.5"
                              >
                                <Badge tone={TX_META[tx.type].tone}>{TX_META[tx.type].label}</Badge>
                                <div className="min-w-0 flex-1">
                                  {tx.note ? (
                                    <p className="truncate text-sm text-ink-2">{tx.note}</p>
                                  ) : (
                                    <p className="text-sm text-muted">—</p>
                                  )}
                                  <p className="text-[11px] text-muted">{fmtDateTime(tx.createdAt)}</p>
                                </div>
                                <SignedAmount amount={tx.amount} />
                              </motion.div>
                            ))}
                          </AnimatePresence>
                        </div>
                      )}
                    </Card>
                  </>
                )}
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </div>

      {/* ---------- New member modal ---------- */}
      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="New member"
        footer={
          <>
            <Button variant="ghost" onClick={() => setCreateOpen(false)}>
              Cancel
            </Button>
            <Button icon={UserPlus} loading={busy === 'create'} onClick={() => void doCreate()}>
              Create member
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <Field label="Code">
              <Input
                placeholder="auto"
                value={createForm.code}
                onChange={(e) => setCreateForm((f) => ({ ...f, code: e.target.value }))}
              />
            </Field>
            <Field label="Full name *">
              <Input
                autoFocus
                value={createForm.fullName}
                onChange={(e) => setCreateForm((f) => ({ ...f, fullName: e.target.value }))}
              />
            </Field>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Phone">
              <Input
                value={createForm.phone}
                onChange={(e) => setCreateForm((f) => ({ ...f, phone: e.target.value }))}
              />
            </Field>
            <Field label="Email">
              <Input
                type="email"
                value={createForm.email}
                onChange={(e) => setCreateForm((f) => ({ ...f, email: e.target.value }))}
              />
            </Field>
          </div>
          <Field label="Notes">
            <Input
              value={createForm.notes}
              onChange={(e) => setCreateForm((f) => ({ ...f, notes: e.target.value }))}
              onKeyDown={(e) => e.key === 'Enter' && void doCreate()}
            />
          </Field>
        </div>
      </Modal>

      {/* ---------- Top-up modal ---------- */}
      <Modal
        open={topupOpen}
        onClose={() => setTopupOpen(false)}
        title={detail ? `Top-up — ${detail.fullName}` : 'Top-up'}
        footer={
          <>
            <Button variant="ghost" onClick={() => setTopupOpen(false)}>
              Cancel
            </Button>
            <Button icon={Wallet} loading={busy === 'topup'} onClick={() => void doTopup()}>
              Add funds
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <Field label="Amount">
            <Input
              type="number"
              min={0.01}
              step={0.01}
              placeholder="250.00"
              value={topupAmount}
              onChange={(e) => setTopupAmount(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && void doTopup()}
              autoFocus
            />
          </Field>
          <Field label="Payment method">
            <Select value={topupMethod} onChange={(e) => setTopupMethod(e.target.value as 'CASH' | 'CARD')}>
              <option value="CASH">Cash</option>
              <option value="CARD">Card</option>
            </Select>
          </Field>
          {detail && (
            <p className="text-xs text-muted">
              Current balance {fmtMoney(detail.balance)}
              {(() => {
                const minor = parseMajor(topupAmount);
                return minor !== null && minor > 0 ? ` → ${fmtMoney(detail.balance + minor)}` : '';
              })()}
            </p>
          )}
        </div>
      </Modal>

      {/* ---------- Adjust modal (admin) ---------- */}
      <Modal
        open={adjustOpen}
        onClose={() => setAdjustOpen(false)}
        title={detail ? `Adjust balance — ${detail.fullName}` : 'Adjust balance'}
        footer={
          <>
            <Button variant="ghost" onClick={() => setAdjustOpen(false)}>
              Cancel
            </Button>
            <Button icon={SlidersHorizontal} loading={busy === 'adjust'} onClick={() => void doAdjust()}>
              Apply adjustment
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <Field label="Amount (use a negative value to deduct)">
            <Input
              type="number"
              step={0.01}
              placeholder="-50.00"
              value={adjustAmount}
              onChange={(e) => setAdjustAmount(e.target.value)}
              autoFocus
            />
          </Field>
          <Field label="Note *">
            <Input
              placeholder="Reason for the adjustment"
              value={adjustNote}
              onChange={(e) => setAdjustNote(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && void doAdjust()}
            />
          </Field>
          {detail && (
            <p className="text-xs text-muted">
              Current balance {fmtMoney(detail.balance)}
              {(() => {
                const minor = parseMajor(adjustAmount);
                return minor !== null && minor !== 0 ? ` → ${fmtMoney(detail.balance + minor)}` : '';
              })()}
            </p>
          )}
        </div>
      </Modal>

      {/* ---------- Edit modal ---------- */}
      <Modal
        open={editOpen}
        onClose={() => setEditOpen(false)}
        title={detail ? `Edit — ${detail.fullName}` : 'Edit member'}
        footer={
          <>
            <Button variant="ghost" onClick={() => setEditOpen(false)}>
              Cancel
            </Button>
            <Button icon={Pencil} loading={busy === 'edit'} onClick={() => void doEdit()}>
              Save changes
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <Field label="Full name *">
            <Input
              autoFocus
              value={editForm.fullName}
              onChange={(e) => setEditForm((f) => ({ ...f, fullName: e.target.value }))}
            />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Phone">
              <Input
                value={editForm.phone}
                onChange={(e) => setEditForm((f) => ({ ...f, phone: e.target.value }))}
              />
            </Field>
            <Field label="Email">
              <Input
                type="email"
                value={editForm.email}
                onChange={(e) => setEditForm((f) => ({ ...f, email: e.target.value }))}
              />
            </Field>
          </div>
          <Field label="Notes">
            <Input
              value={editForm.notes}
              onChange={(e) => setEditForm((f) => ({ ...f, notes: e.target.value }))}
            />
          </Field>
          <Field label="Status">
            <Select
              value={editForm.active ? 'true' : 'false'}
              onChange={(e) => setEditForm((f) => ({ ...f, active: e.target.value === 'true' }))}
            >
              <option value="true">Active</option>
              <option value="false">Inactive</option>
            </Select>
          </Field>
        </div>
      </Modal>
    </>
  );
}
