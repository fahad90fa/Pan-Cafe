import { motion } from 'framer-motion';
import { ChevronLeft, ChevronRight, Filter, RefreshCw, RotateCcw, ScrollText } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { AuditLogDTO } from '@pancafe/shared';
import { api } from '../api/client';
import {
  Button,
  Card,
  CardHeader,
  EmptyState,
  Field,
  PageHeader,
  Select,
  SkeletonRows,
  Table,
  Td,
  Th,
} from '../components/ui';
import { fmtDateTime } from '../lib/format';
import { toast } from '../store/toasts';

const TAKE = 50;

const ACTION_OPTIONS = [
  'auth.login',
  'session.start',
  'session.end',
  'order.create',
  'member.topup',
  'staff.create',
  'settings.update',
  'remote.lock',
  'agent.enroll',
];

const ENTITY_OPTIONS = ['Session', 'Order', 'Member', 'StaffUser', 'Computer', 'Tariff', 'Setting'];

interface AuditPage {
  rows: AuditLogDTO[];
  total: number;
}

function errMsg(e: unknown): string | undefined {
  return e instanceof Error ? e.message : undefined;
}

function shortId(id: string): string {
  return id.length > 8 ? id.slice(0, 8) : id;
}

/** Compact one-line preview of the detail payload + full pretty text for the title attr. */
function detailPreview(detail: string): { preview: string; full: string } {
  let compact = detail;
  let full = detail;
  try {
    const parsed: unknown = JSON.parse(detail);
    compact = JSON.stringify(parsed);
    full = JSON.stringify(parsed, null, 2);
  } catch {
    /* not JSON — show raw text */
  }
  const preview = compact.length > 72 ? `${compact.slice(0, 72)}…` : compact;
  return { preview, full };
}

export default function Audit() {
  /* draft filters (edited in the bar) vs applied filters (drive the query) */
  const [draftAction, setDraftAction] = useState('');
  const [draftEntity, setDraftEntity] = useState('');
  const [action, setAction] = useState('');
  const [entity, setEntity] = useState('');

  const [page, setPage] = useState(0);
  const [data, setData] = useState<AuditPage | null>(null);
  const [loading, setLoading] = useState(true);
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    const params = new URLSearchParams({ take: String(TAKE), skip: String(page * TAKE) });
    if (action) params.set('action', action);
    if (entity) params.set('entity', entity);
    api
      .get<AuditPage>(`/audit?${params.toString()}`)
      .then((res) => {
        if (!cancelled) setData(res);
      })
      .catch((e: unknown) => {
        if (!cancelled) toast('error', 'Failed to load audit log', errMsg(e));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [page, action, entity, reloadKey]);

  const applyFilters = () => {
    setAction(draftAction);
    setEntity(draftEntity);
    setPage(0);
  };

  const resetFilters = () => {
    setDraftAction('');
    setDraftEntity('');
    setAction('');
    setEntity('');
    setPage(0);
  };

  const filtered = action !== '' || entity !== '';
  const total = data?.total ?? 0;
  const from = total === 0 ? 0 : page * TAKE + 1;
  const to = Math.min(total, (page + 1) * TAKE);

  return (
    <>
      <PageHeader
        title="Audit Log"
        sub="Every privileged action, recorded and traceable"
        actions={
          <Button
            variant="outline"
            size="sm"
            icon={RefreshCw}
            onClick={() => setReloadKey((k) => k + 1)}
          >
            Refresh
          </Button>
        }
      />

      {/* ---------- Filter bar ---------- */}
      <motion.div
        initial={{ opacity: 0, y: 8 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.25, ease: 'easeOut' }}
      >
        <Card className="mb-6 p-4">
          <div className="flex flex-wrap items-end gap-3">
            <Field label="Action" className="w-56">
              <Select value={draftAction} onChange={(e) => setDraftAction(e.target.value)}>
                <option value="">All actions</option>
                {ACTION_OPTIONS.map((a) => (
                  <option key={a} value={a}>
                    {a}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Entity" className="w-48">
              <Select value={draftEntity} onChange={(e) => setDraftEntity(e.target.value)}>
                <option value="">All entities</option>
                {ENTITY_OPTIONS.map((en) => (
                  <option key={en} value={en}>
                    {en}
                  </option>
                ))}
              </Select>
            </Field>
            <div className="flex items-center gap-2">
              <Button icon={Filter} onClick={applyFilters}>
                Apply
              </Button>
              <Button variant="ghost" icon={RotateCcw} onClick={resetFilters}>
                Reset
              </Button>
            </div>
          </div>
        </Card>
      </motion.div>

      {/* ---------- Log table ---------- */}
      <motion.div
        initial={{ opacity: 0, y: 8 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.25, delay: 0.05, ease: 'easeOut' }}
      >
        <Card>
          <CardHeader
            title="Entries"
            sub={total > 0 ? `Showing ${from}–${to} of ${total}` : 'System and staff activity'}
            action={
              <div className="flex items-center gap-1.5">
                <Button
                  size="sm"
                  variant="outline"
                  icon={ChevronLeft}
                  disabled={page === 0 || loading}
                  onClick={() => setPage((p) => Math.max(0, p - 1))}
                >
                  Prev
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={loading || (page + 1) * TAKE >= total}
                  onClick={() => setPage((p) => p + 1)}
                >
                  Next
                  <ChevronRight size={13} />
                </Button>
              </div>
            }
          />
          {loading ? (
            <SkeletonRows rows={8} />
          ) : !data || data.rows.length === 0 ? (
            <EmptyState
              icon={ScrollText}
              title={filtered ? 'No entries match these filters' : 'No audit entries yet'}
              sub={
                filtered
                  ? 'Try a broader action or entity filter.'
                  : 'Actions taken by staff and the system will appear here.'
              }
              action={
                filtered ? (
                  <Button size="sm" variant="outline" icon={RotateCcw} onClick={resetFilters}>
                    Reset filters
                  </Button>
                ) : undefined
              }
            />
          ) : (
            <div className="p-4 pt-2">
              <Table>
                <thead>
                  <tr>
                    <Th>Time</Th>
                    <Th>Staff</Th>
                    <Th>Action</Th>
                    <Th>Entity</Th>
                    <Th>Detail</Th>
                    <Th>IP</Th>
                  </tr>
                </thead>
                <tbody>
                  {data.rows.map((r, i) => {
                    const detail = r.detail ? detailPreview(r.detail) : null;
                    return (
                      <motion.tr
                        key={r.id}
                        initial={{ opacity: 0, y: 4 }}
                        animate={{ opacity: 1, y: 0 }}
                        transition={{ duration: 0.2, delay: Math.min(i * 0.03, 0.3) }}
                      >
                        <Td className="whitespace-nowrap">{fmtDateTime(r.createdAt)}</Td>
                        <Td>
                          {r.staffName ?? <span className="italic text-muted">system</span>}
                        </Td>
                        <Td>
                          <span className="font-mono text-xs text-accent">{r.action}</span>
                        </Td>
                        <Td className="whitespace-nowrap">
                          <span className="text-ink">{r.entity}</span>
                          {r.entityId && (
                            <span className="ml-1.5 font-mono text-xs text-muted" title={r.entityId}>
                              #{shortId(r.entityId)}
                            </span>
                          )}
                        </Td>
                        <Td>
                          {detail ? (
                            <span
                              className="block max-w-[320px] truncate font-mono text-xs text-ink-2"
                              title={detail.full}
                            >
                              {detail.preview}
                            </span>
                          ) : (
                            <span className="text-muted">—</span>
                          )}
                        </Td>
                        <Td>
                          {r.ip ? (
                            <span className="font-mono text-xs">{r.ip}</span>
                          ) : (
                            <span className="text-muted">—</span>
                          )}
                        </Td>
                      </motion.tr>
                    );
                  })}
                </tbody>
              </Table>
            </div>
          )}
        </Card>
      </motion.div>
    </>
  );
}
