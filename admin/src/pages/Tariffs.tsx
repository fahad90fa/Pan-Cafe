import { AnimatePresence, motion } from 'framer-motion';
import { Ban, Clock3, Package, Pencil, Plus, Star, Tags } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { TariffDTO, TariffKind } from '@pancafe/shared';
import { api } from '../api/client';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  Field,
  Input,
  Modal,
  PageHeader,
  SkeletonRows,
  cn,
} from '../components/ui';
import { fmtMoney } from '../lib/format';
import { useAuth } from '../store/auth';
import { toast } from '../store/toasts';

function errMsg(e: unknown): string | undefined {
  return e instanceof Error ? e.message : undefined;
}

/** "250.50" (major units) -> 25050 minor units, or null when not a number. */
function parseMajor(v: string): number | null {
  const n = parseFloat(v);
  if (!Number.isFinite(n)) return null;
  return Math.round(n * 100);
}

interface TariffForm {
  kind: TariffKind;
  name: string;
  description: string;
  isDefault: boolean;
  pricePerHour: string; // major units per hour
  fixedMinutes: string;
  fixedPrice: string; // major units
}

const EMPTY_FORM: TariffForm = {
  kind: 'HOURLY',
  name: '',
  description: '',
  isDefault: false,
  pricePerHour: '',
  fixedMinutes: '',
  fixedPrice: '',
};

const KIND_OPTIONS: { kind: TariffKind; label: string; icon: typeof Clock3 }[] = [
  { kind: 'HOURLY', label: 'Hourly', icon: Clock3 },
  { kind: 'PACKAGE', label: 'Package', icon: Package },
];

function PriceLine({ t }: { t: TariffDTO }) {
  if (t.kind === 'HOURLY') {
    return (
      <p className="text-2xl font-bold tabular-nums text-ink">
        {fmtMoney(t.pricePerHour)}
        <span className="ml-1 text-sm font-medium text-muted">/hr</span>
      </p>
    );
  }
  return (
    <p className="text-2xl font-bold tabular-nums text-ink">
      {t.fixedMinutes ?? 0}
      <span className="text-sm font-medium text-muted">min</span>
      <span className="mx-1.5 text-muted">—</span>
      {fmtMoney(t.fixedPrice ?? 0)}
    </p>
  );
}

export default function Tariffs() {
  const isAdmin = useAuth((s) => s.staff?.role === 'ADMIN');

  const [tariffs, setTariffs] = useState<TariffDTO[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [includeInactive, setIncludeInactive] = useState(false);
  const seqRef = useRef(0);

  const [busy, setBusy] = useState<string | null>(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<TariffDTO | null>(null);
  const [form, setForm] = useState<TariffForm>(EMPTY_FORM);
  const [confirmTarget, setConfirmTarget] = useState<TariffDTO | null>(null);

  /* ---------- data ---------- */

  const load = useCallback(
    async (silent = false) => {
      const seq = ++seqRef.current;
      if (!silent) setLoading(true);
      try {
        const rows = await api.get<TariffDTO[]>(`/tariffs${includeInactive ? '?includeInactive=1' : ''}`);
        if (seqRef.current === seq) setTariffs(rows);
      } catch (e) {
        if (seqRef.current === seq) toast('error', 'Failed to load tariffs', errMsg(e));
      } finally {
        if (seqRef.current === seq && !silent) setLoading(false);
      }
    },
    [includeInactive]
  );

  useEffect(() => {
    void load();
  }, [load]);

  /* ---------- modal helpers ---------- */

  const openCreate = () => {
    setEditing(null);
    setForm(EMPTY_FORM);
    setModalOpen(true);
  };

  const openEdit = (t: TariffDTO) => {
    setEditing(t);
    setForm({
      kind: t.kind,
      name: t.name,
      description: t.description ?? '',
      isDefault: t.isDefault,
      pricePerHour: t.pricePerHour > 0 ? (t.pricePerHour / 100).toFixed(2) : '',
      fixedMinutes: t.fixedMinutes !== null ? String(t.fixedMinutes) : '',
      fixedPrice: t.fixedPrice !== null ? (t.fixedPrice / 100).toFixed(2) : '',
    });
    setModalOpen(true);
  };

  /* ---------- mutations ---------- */

  const doSave = async () => {
    const name = form.name.trim();
    if (!name) {
      toast('error', 'Name is required');
      return;
    }

    let pricePerHour = 0;
    let fixedMinutes: number | null = null;
    let fixedPrice: number | null = null;

    if (form.kind === 'HOURLY') {
      const minor = parseMajor(form.pricePerHour);
      if (minor === null || minor <= 0) {
        toast('error', 'Enter a valid price per hour');
        return;
      }
      pricePerHour = minor;
    } else {
      const minutes = parseInt(form.fixedMinutes, 10);
      if (!Number.isFinite(minutes) || minutes <= 0) {
        toast('error', 'Enter valid package minutes');
        return;
      }
      const minor = parseMajor(form.fixedPrice);
      if (minor === null || minor < 0) {
        toast('error', 'Enter a valid package price');
        return;
      }
      fixedMinutes = minutes;
      fixedPrice = minor;
    }

    const description = form.description.trim();
    setBusy('save');
    try {
      if (editing) {
        await api.patch(`/tariffs/${editing.id}`, {
          name,
          kind: form.kind,
          pricePerHour,
          fixedMinutes,
          fixedPrice,
          description: description || null,
          isDefault: form.isDefault,
        });
        toast('success', 'Tariff updated', name);
      } else {
        await api.post('/tariffs', {
          name,
          kind: form.kind,
          pricePerHour,
          ...(fixedMinutes !== null ? { fixedMinutes } : {}),
          ...(fixedPrice !== null ? { fixedPrice } : {}),
          ...(description ? { description } : {}),
          isDefault: form.isDefault,
        });
        toast('success', 'Tariff created', name);
      }
      setModalOpen(false);
      await load(true);
    } catch (e) {
      toast('error', editing ? 'Failed to update tariff' : 'Failed to create tariff', errMsg(e));
    } finally {
      setBusy(null);
    }
  };

  const doMakeDefault = async (t: TariffDTO) => {
    setBusy(`default-${t.id}`);
    try {
      await api.post(`/tariffs/${t.id}/make-default`);
      toast('success', 'Default tariff updated', t.name);
      await load(true);
    } catch (e) {
      toast('error', 'Failed to set default tariff', errMsg(e));
    } finally {
      setBusy(null);
    }
  };

  const doDeactivate = async () => {
    if (!confirmTarget) return;
    setBusy('deactivate');
    try {
      await api.del(`/tariffs/${confirmTarget.id}`);
      toast('success', 'Tariff deactivated', confirmTarget.name);
      setConfirmTarget(null);
      await load(true);
    } catch (e) {
      toast('error', 'Failed to deactivate tariff', errMsg(e));
    } finally {
      setBusy(null);
    }
  };

  /* ---------- render ---------- */

  const editingInactive = editing !== null && !editing.active;

  return (
    <>
      <PageHeader
        title="Tariffs"
        sub="Hourly rates and prepaid time packages"
        actions={
          <>
            <button
              type="button"
              role="switch"
              aria-checked={includeInactive}
              onClick={() => setIncludeInactive((v) => !v)}
              className="group flex items-center gap-2 rounded-xl px-2 py-1.5 transition-colors hover:bg-card-2"
            >
              <span
                className={cn(
                  'relative h-5 w-9 shrink-0 rounded-full border transition-colors duration-150',
                  includeInactive ? 'border-accent/50 bg-accent/25' : 'border-line bg-card-2'
                )}
              >
                <span
                  className={cn(
                    'absolute top-[3px] h-3 w-3 rounded-full transition-all duration-150',
                    includeInactive ? 'left-[19px] bg-accent' : 'left-[3px] bg-muted'
                  )}
                />
              </span>
              <span className="text-xs font-medium text-ink-2 group-hover:text-ink">Show deactivated</span>
            </button>
            {isAdmin && (
              <Button icon={Plus} onClick={openCreate}>
                New tariff
              </Button>
            )}
          </>
        }
      />

      {loading ? (
        <Card>
          <SkeletonRows rows={6} />
        </Card>
      ) : !tariffs || tariffs.length === 0 ? (
        <Card>
          <EmptyState
            icon={Tags}
            title={includeInactive ? 'No tariffs at all' : 'No active tariffs'}
            sub={
              includeInactive
                ? 'Create the first tariff to start charging for computer time.'
                : 'Create a tariff, or flip "Show deactivated" to see retired ones.'
            }
            action={
              isAdmin ? (
                <Button size="sm" icon={Plus} onClick={openCreate}>
                  New tariff
                </Button>
              ) : undefined
            }
          />
        </Card>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          <AnimatePresence initial={false}>
            {tariffs.map((t, i) => (
              <motion.div
                key={t.id}
                layout
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0, transition: { duration: 0.22, delay: i * 0.03, ease: 'easeOut' } }}
                exit={{ opacity: 0, transition: { duration: 0.12 } }}
              >
                <Card
                  glow={t.isDefault && t.active}
                  className={cn(
                    'flex h-full flex-col p-5 transition-opacity',
                    t.isDefault && t.active && 'border-accent/30',
                    !t.active && 'opacity-50'
                  )}
                >
                  <div className="flex items-start justify-between gap-3">
                    <h3 className="min-w-0 truncate text-base font-bold text-ink">{t.name}</h3>
                    <div className="flex shrink-0 flex-wrap justify-end gap-1.5">
                      <Badge tone={t.kind === 'HOURLY' ? 'accent' : 'info'}>
                        {t.kind === 'HOURLY' ? <Clock3 size={11} /> : <Package size={11} />}
                        {t.kind === 'HOURLY' ? 'Hourly' : 'Package'}
                      </Badge>
                      {t.isDefault && (
                        <Badge tone="good">
                          <Star size={11} />
                          Default
                        </Badge>
                      )}
                      {!t.active && <Badge tone="neutral">Inactive</Badge>}
                    </div>
                  </div>

                  <div className="mt-4">
                    <PriceLine t={t} />
                  </div>

                  <p className="mt-2 flex-1 text-xs leading-relaxed text-muted">
                    {t.description ?? 'No description'}
                  </p>

                  {isAdmin && (
                    <div className="mt-4 flex flex-wrap items-center gap-1.5 border-t border-line pt-3">
                      <Button size="sm" variant="ghost" icon={Pencil} onClick={() => openEdit(t)}>
                        Edit
                      </Button>
                      {t.active && !t.isDefault && (
                        <Button
                          size="sm"
                          variant="outline"
                          icon={Star}
                          loading={busy === `default-${t.id}`}
                          onClick={() => void doMakeDefault(t)}
                        >
                          Make default
                        </Button>
                      )}
                      {t.active && (
                        <Button
                          size="sm"
                          variant="danger"
                          icon={Ban}
                          className="ml-auto"
                          onClick={() => setConfirmTarget(t)}
                        >
                          Deactivate
                        </Button>
                      )}
                    </div>
                  )}
                </Card>
              </motion.div>
            ))}
          </AnimatePresence>
        </div>
      )}

      {/* ---------- create / edit modal ---------- */}
      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editing ? `Edit tariff — ${editing.name}` : 'New tariff'}
        footer={
          <>
            <Button variant="ghost" onClick={() => setModalOpen(false)}>
              Cancel
            </Button>
            <Button icon={editing ? Pencil : Plus} loading={busy === 'save'} onClick={() => void doSave()}>
              {editing ? 'Save changes' : 'Create tariff'}
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <Field label="Billing kind">
            <div className="grid grid-cols-2 gap-1 rounded-xl border border-line bg-card-2 p-1">
              {KIND_OPTIONS.map((opt) => (
                <button
                  key={opt.kind}
                  type="button"
                  onClick={() => setForm((f) => ({ ...f, kind: opt.kind }))}
                  className={cn(
                    'flex h-9 items-center justify-center gap-1.5 rounded-lg border text-xs font-semibold transition-colors',
                    form.kind === opt.kind
                      ? 'border-accent/40 bg-accent/15 text-accent'
                      : 'border-transparent text-ink-2 hover:text-ink'
                  )}
                >
                  <opt.icon size={13} />
                  {opt.label}
                </button>
              ))}
            </div>
          </Field>

          <Field label="Name *">
            <Input
              autoFocus
              placeholder={form.kind === 'HOURLY' ? 'Standard hourly' : 'Night pack 3h'}
              value={form.name}
              onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
            />
          </Field>

          {form.kind === 'HOURLY' ? (
            <Field label="Price per hour *">
              <Input
                type="number"
                min={0.01}
                step={0.01}
                placeholder="250.00"
                value={form.pricePerHour}
                onChange={(e) => setForm((f) => ({ ...f, pricePerHour: e.target.value }))}
              />
            </Field>
          ) : (
            <div className="grid grid-cols-2 gap-3">
              <Field label="Minutes *">
                <Input
                  type="number"
                  min={1}
                  step={1}
                  placeholder="180"
                  value={form.fixedMinutes}
                  onChange={(e) => setForm((f) => ({ ...f, fixedMinutes: e.target.value }))}
                />
              </Field>
              <Field label="Package price *">
                <Input
                  type="number"
                  min={0}
                  step={0.01}
                  placeholder="600.00"
                  value={form.fixedPrice}
                  onChange={(e) => setForm((f) => ({ ...f, fixedPrice: e.target.value }))}
                />
              </Field>
            </div>
          )}

          <Field label="Description">
            <Input
              placeholder="Shown to staff when starting sessions"
              value={form.description}
              onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))}
              onKeyDown={(e) => e.key === 'Enter' && void doSave()}
            />
          </Field>

          <label
            className={cn(
              'flex items-center gap-2.5 rounded-xl border border-line bg-card-2 px-3 py-2.5',
              editingInactive ? 'cursor-not-allowed opacity-60' : 'cursor-pointer'
            )}
          >
            <input
              type="checkbox"
              className="h-4 w-4 accent-accent"
              checked={form.isDefault}
              disabled={editingInactive}
              onChange={(e) => setForm((f) => ({ ...f, isDefault: e.target.checked }))}
            />
            <span className="text-sm text-ink-2">Use as the default tariff</span>
          </label>
          {editingInactive ? (
            <p className="text-xs text-muted">An inactive tariff cannot be the default.</p>
          ) : (
            form.isDefault && (
              <p className="text-xs text-muted">Any other tariff currently marked as default will lose the flag.</p>
            )
          )}
        </div>
      </Modal>

      {/* ---------- deactivate confirm ---------- */}
      <Modal
        open={confirmTarget !== null}
        onClose={() => setConfirmTarget(null)}
        title="Deactivate tariff"
        footer={
          <>
            <Button variant="ghost" onClick={() => setConfirmTarget(null)}>
              Cancel
            </Button>
            <Button variant="danger" icon={Ban} loading={busy === 'deactivate'} onClick={() => void doDeactivate()}>
              Deactivate
            </Button>
          </>
        }
      >
        <p className="text-sm text-ink-2">
          Deactivate <span className="font-semibold text-ink">{confirmTarget?.name}</span>? It will no longer be
          offered when starting sessions.
          {confirmTarget?.isDefault && ' It is the current default — the cafe will be left without a default tariff.'}
        </p>
        <p className="mt-2 text-xs text-muted">
          Existing sessions are unaffected. Deactivated tariffs stay visible via “Show deactivated”.
        </p>
      </Modal>
    </>
  );
}
