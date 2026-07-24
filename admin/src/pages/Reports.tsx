import { AnimatePresence, motion } from 'framer-motion';
import {
  Activity,
  AlertTriangle,
  BarChart3,
  Monitor,
  Package,
  RefreshCw,
  ShoppingCart,
  TrendingUp,
  UserPlus,
  Wallet,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { EV_SESSION_ENDED, EV_SESSION_STARTED } from '@pancafe/shared';
import { api } from '../api/client';
import { onSocket } from '../api/socket';
import { CHART, SERIES, axisProps, gridProps, tooltipStyle } from '../components/chartTheme';
import {
  Badge,
  Button,
  Card,
  CardHeader,
  EmptyState,
  PageHeader,
  SkeletonRows,
  StatTile,
  Table,
  Td,
  Th,
  cn,
} from '../components/ui';
import { fmtDate, fmtMoney } from '../lib/format';
import { toast } from '../store/toasts';

/* ---------- API shapes ---------- */

interface RevenueBuckets {
  CASH: number;
  CARD: number;
  MEMBER_BALANCE: number;
  total: number;
}

interface LowStockProduct {
  id: string;
  name: string;
  stockQty: number;
  lowStockThreshold: number;
}

interface TodayReport {
  revenue: RevenueBuckets;
  sessionsStarted: number;
  activeSessions: number;
  ordersCount: number;
  printJobs: number;
  newMembers: number;
  lowStockProducts: LowStockProduct[];
}

interface DailyPoint {
  date: string;
  cash: number;
  card: number;
  memberBalance: number;
  total: number;
  sessionsStarted: number;
}

interface TopProduct {
  productId: string;
  name: string;
  qtySold: number;
  revenue: number;
}

interface UsageRow {
  computerId: string;
  name: string;
  sessions: number;
  minutes: number;
  revenue: number;
}

interface RangeSummary {
  from: string;
  to: string;
  revenue: RevenueBuckets;
  paymentsCount: number;
  sessions: { count: number; minutes: number; revenue: number };
  orders: { count: number; total: number };
  topups: number;
  printing: { jobs: number; pages: number; amount: number };
}

/* ---------- helpers ---------- */

const DAY_MS = 86_400_000;

type DaysWindow = 7 | 14 | 30;
type RangePreset = 'today' | '7d' | '30d' | 'month';

const PRESETS: { value: RangePreset; label: string }[] = [
  { value: 'today', label: 'Today' },
  { value: '7d', label: '7d' },
  { value: '30d', label: '30d' },
  { value: 'month', label: 'Month' },
];

function presetFrom(preset: RangePreset): Date {
  const now = new Date();
  switch (preset) {
    case 'today':
      return new Date(now.getFullYear(), now.getMonth(), now.getDate());
    case '7d':
      return new Date(now.getTime() - 7 * DAY_MS);
    case '30d':
      return new Date(now.getTime() - 30 * DAY_MS);
    case 'month':
      return new Date(now.getFullYear(), now.getMonth(), 1);
  }
}

function errMsg(e: unknown): string | undefined {
  return e instanceof Error ? e.message : undefined;
}

/** Axis-tick money: minor units -> compact major units ("850", "1.2k"). */
function compactMoney(minor: number): string {
  const major = minor / 100;
  const abs = Math.abs(major);
  if (abs >= 1_000_000) return `${(major / 1_000_000).toFixed(1)}M`;
  if (abs >= 1_000) return `${(major / 1_000).toFixed(1)}k`;
  return String(Math.round(major));
}

function dayTooltipLabel(iso: string): string {
  return new Date(`${iso}T00:00:00`).toLocaleDateString([], {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
  });
}

function hoursLabel(minutes: number): string {
  return `${(minutes / 60).toFixed(1)} h`;
}

/* ---------- small pieces ---------- */

function ChipRow<T extends string | number>({
  options,
  value,
  onChange,
}: {
  options: { value: T; label: string }[];
  value: T;
  onChange: (v: T) => void;
}) {
  return (
    <div className="flex items-center gap-1">
      {options.map((o) => (
        <button
          key={String(o.value)}
          onClick={() => onChange(o.value)}
          className={cn(
            'h-7 rounded-full border px-3 text-xs font-medium transition-colors',
            o.value === value
              ? 'border-accent/40 bg-accent/15 text-accent'
              : 'border-line text-ink-2 hover:border-accent/40 hover:text-ink'
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

const sectionMotion = (delay: number) => ({
  initial: { opacity: 0, y: 8 },
  animate: { opacity: 1, y: 0 },
  transition: { duration: 0.25, delay, ease: 'easeOut' as const },
});

/* ---------- page ---------- */

export default function Reports() {
  const [today, setToday] = useState<TodayReport | null>(null);
  const [todayLoading, setTodayLoading] = useState(true);

  const [days, setDays] = useState<DaysWindow>(14);
  const [daily, setDaily] = useState<DailyPoint[] | null>(null);
  const [dailyLoading, setDailyLoading] = useState(true);

  const [topProducts, setTopProducts] = useState<TopProduct[] | null>(null);
  const [topLoading, setTopLoading] = useState(true);

  const [usage, setUsage] = useState<UsageRow[] | null>(null);
  const [usageLoading, setUsageLoading] = useState(true);

  const [preset, setPreset] = useState<RangePreset>('7d');
  const [summary, setSummary] = useState<RangeSummary | null>(null);
  const [summaryLoading, setSummaryLoading] = useState(true);

  const [refreshKey, setRefreshKey] = useState(0);

  /* ---------- loaders ---------- */

  const loadToday = useCallback(async (silent = false) => {
    if (!silent) setTodayLoading(true);
    try {
      setToday(await api.get<TodayReport>('/reports/today'));
    } catch (e) {
      toast('error', "Failed to load today's stats", errMsg(e));
    } finally {
      if (!silent) setTodayLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadToday(refreshKey > 0);
  }, [loadToday, refreshKey]);

  // keep the headline tiles live as sessions come and go
  useEffect(() => {
    const offStarted = onSocket(EV_SESSION_STARTED, () => void loadToday(true));
    const offEnded = onSocket(EV_SESSION_ENDED, () => void loadToday(true));
    return () => {
      offStarted();
      offEnded();
    };
  }, [loadToday]);

  useEffect(() => {
    let cancelled = false;
    setDailyLoading(true);
    api
      .get<DailyPoint[]>(`/reports/daily?days=${days}`)
      .then((rows) => {
        if (!cancelled) setDaily(rows);
      })
      .catch((e: unknown) => {
        if (!cancelled) toast('error', 'Failed to load daily revenue', errMsg(e));
      })
      .finally(() => {
        if (!cancelled) setDailyLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [days, refreshKey]);

  useEffect(() => {
    let cancelled = false;
    setTopLoading(true);
    api
      .get<TopProduct[]>('/reports/top-products?days=30')
      .then((rows) => {
        if (!cancelled) setTopProducts(rows);
      })
      .catch((e: unknown) => {
        if (!cancelled) toast('error', 'Failed to load top products', errMsg(e));
      })
      .finally(() => {
        if (!cancelled) setTopLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [refreshKey]);

  useEffect(() => {
    let cancelled = false;
    setUsageLoading(true);
    api
      .get<UsageRow[]>('/reports/usage?days=14')
      .then((rows) => {
        if (!cancelled) setUsage(rows);
      })
      .catch((e: unknown) => {
        if (!cancelled) toast('error', 'Failed to load computer usage', errMsg(e));
      })
      .finally(() => {
        if (!cancelled) setUsageLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [refreshKey]);

  useEffect(() => {
    let cancelled = false;
    setSummaryLoading(true);
    const from = presetFrom(preset).toISOString();
    const to = new Date().toISOString();
    api
      .get<RangeSummary>(
        `/reports/summary?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`
      )
      .then((data) => {
        if (!cancelled) setSummary(data);
      })
      .catch((e: unknown) => {
        if (!cancelled) toast('error', 'Failed to load range summary', errMsg(e));
      })
      .finally(() => {
        if (!cancelled) setSummaryLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [preset, refreshKey]);

  /* ---------- derived ---------- */

  const tickDay = useCallback(
    (iso: string) => {
      const d = new Date(`${iso}T00:00:00`);
      return days === 7
        ? d.toLocaleDateString([], { weekday: 'short' })
        : d.toLocaleDateString([], { day: 'numeric', month: 'short' });
    },
    [days]
  );

  const chartHasData = useMemo(
    () => (daily ?? []).some((d) => d.total > 0),
    [daily]
  );

  const maxProductRevenue = useMemo(
    () => Math.max(0, ...(topProducts ?? []).map((p) => p.revenue)),
    [topProducts]
  );

  const usageSorted = useMemo(
    () => [...(usage ?? [])].sort((a, b) => b.revenue - a.revenue),
    [usage]
  );

  const figures = useMemo(() => {
    if (!summary) return [];
    return [
      { label: 'Cash', value: fmtMoney(summary.revenue.CASH) },
      { label: 'Card', value: fmtMoney(summary.revenue.CARD) },
      { label: 'Member balance', value: fmtMoney(summary.revenue.MEMBER_BALANCE) },
      {
        label: 'Total revenue',
        value: fmtMoney(summary.revenue.total),
        sub: `${summary.paymentsCount} payments`,
        highlight: true,
      },
      { label: 'Top-ups', value: fmtMoney(summary.topups) },
      {
        label: 'Sessions',
        value: String(summary.sessions.count),
        sub: `${fmtMoney(summary.sessions.revenue)} collected`,
      },
      { label: 'Hours sold', value: hoursLabel(summary.sessions.minutes) },
      { label: 'Orders', value: String(summary.orders.count) },
      { label: 'Orders total', value: fmtMoney(summary.orders.total) },
      {
        label: 'Printing',
        value: fmtMoney(summary.printing.amount),
        sub: `${summary.printing.jobs} jobs · ${summary.printing.pages} pages`,
      },
    ] as { label: string; value: string; sub?: string; highlight?: boolean }[];
  }, [summary]);

  /* ---------- render ---------- */

  return (
    <>
      <PageHeader
        title="Reports"
        sub="Revenue, usage and product analytics"
        actions={
          <Button
            variant="outline"
            size="sm"
            icon={RefreshCw}
            onClick={() => setRefreshKey((k) => k + 1)}
          >
            Refresh
          </Button>
        }
      />

      {/* ---------- today tiles ---------- */}
      {todayLoading ? (
        <div className="grid grid-cols-2 gap-4 md:grid-cols-3 xl:grid-cols-5">
          {Array.from({ length: 5 }, (_, i) => (
            <div key={i} className="skeleton h-[104px] rounded-2xl" />
          ))}
        </div>
      ) : today ? (
        <div className="grid grid-cols-2 gap-4 md:grid-cols-3 xl:grid-cols-5">
          {[
            {
              label: 'Revenue today',
              value: fmtMoney(today.revenue.total),
              sub: `${fmtMoney(today.revenue.CASH)} cash · ${fmtMoney(today.revenue.CARD)} card`,
              icon: Wallet,
              accent: true,
            },
            {
              label: 'Sessions started',
              value: String(today.sessionsStarted),
              sub: 'since midnight',
              icon: TrendingUp,
            },
            {
              label: 'Active now',
              value: String(today.activeSessions),
              sub: 'sessions running',
              icon: Activity,
            },
            {
              label: 'Orders',
              value: String(today.ordersCount),
              sub: `${today.printJobs} print jobs`,
              icon: ShoppingCart,
            },
            {
              label: 'New members',
              value: String(today.newMembers),
              sub: 'joined today',
              icon: UserPlus,
            },
          ].map((t, i) => (
            <motion.div
              key={t.label}
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.25, delay: i * 0.03, ease: 'easeOut' }}
            >
              <StatTile
                label={t.label}
                value={<span className="tabular-nums">{t.value}</span>}
                sub={<span className="tabular-nums">{t.sub}</span>}
                icon={t.icon}
                accent={t.accent}
              />
            </motion.div>
          ))}
        </div>
      ) : null}

      {/* ---------- revenue chart ---------- */}
      <motion.div {...sectionMotion(0.05)} className="mt-6">
        <Card>
          <CardHeader
            title={`Revenue — last ${days} days`}
            sub="Daily payments split by method"
            action={
              <ChipRow<DaysWindow>
                options={[
                  { value: 7, label: '7' },
                  { value: 14, label: '14' },
                  { value: 30, label: '30' },
                ]}
                value={days}
                onChange={setDays}
              />
            }
          />
          {dailyLoading ? (
            <SkeletonRows rows={6} />
          ) : !daily || daily.length === 0 || !chartHasData ? (
            <EmptyState
              icon={BarChart3}
              title="No revenue in this window"
              sub="Payments will stack up here as sessions, orders and top-ups come in."
            />
          ) : (
            <div className="p-4 pt-2" style={{ height: 280 }}>
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={daily} margin={{ top: 4, right: 8, left: 0, bottom: 0 }}>
                  <CartesianGrid {...gridProps} />
                  <XAxis
                    dataKey="date"
                    {...axisProps}
                    tickFormatter={tickDay}
                    interval="preserveStartEnd"
                    minTickGap={12}
                  />
                  <YAxis {...axisProps} tickFormatter={compactMoney} width={44} />
                  <Tooltip
                    {...tooltipStyle}
                    formatter={(value: unknown, name: unknown) => [
                      fmtMoney(Number(value)),
                      String(name),
                    ]}
                    labelFormatter={(label: unknown) => dayTooltipLabel(String(label))}
                  />
                  <Legend
                    verticalAlign="top"
                    align="right"
                    iconType="circle"
                    iconSize={8}
                    height={28}
                    formatter={(value: unknown) => (
                      <span style={{ color: CHART.inkMuted, fontSize: 11 }}>{String(value)}</span>
                    )}
                  />
                  <Bar dataKey="cash" name="Cash" stackId="rev" fill={SERIES[0]} barSize={18} />
                  <Bar dataKey="card" name="Card" stackId="rev" fill={SERIES[1]} barSize={18} />
                  <Bar
                    dataKey="memberBalance"
                    name="Member balance"
                    stackId="rev"
                    fill={SERIES[2]}
                    barSize={18}
                    radius={[4, 4, 0, 0]}
                  />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </Card>
      </motion.div>

      {/* ---------- top products / usage ---------- */}
      <div className="mt-6 grid gap-6 lg:grid-cols-2">
        <motion.div {...sectionMotion(0.08)}>
          <Card className="h-full">
            <CardHeader title="Top products (30d)" sub="Best sellers by revenue" />
            {topLoading ? (
              <SkeletonRows rows={6} />
            ) : !topProducts || topProducts.length === 0 ? (
              <EmptyState
                icon={Package}
                title="No product sales yet"
                sub="Sell something from the Point of Sale to rank products here."
              />
            ) : (
              <div className="space-y-3 p-4 pt-2">
                <AnimatePresence initial={false}>
                  {topProducts.map((p, i) => {
                    const pct = maxProductRevenue > 0 ? (p.revenue / maxProductRevenue) * 100 : 0;
                    return (
                      <motion.div
                        key={p.productId}
                        initial={{ opacity: 0, y: 4 }}
                        animate={{ opacity: 1, y: 0 }}
                        exit={{ opacity: 0 }}
                        transition={{ duration: 0.2, delay: i * 0.03 }}
                        className="flex items-center gap-3"
                      >
                        <span className="w-5 shrink-0 text-right text-xs font-semibold tabular-nums text-muted">
                          {i + 1}
                        </span>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-baseline justify-between gap-3">
                            <p className="truncate text-sm font-medium text-ink">{p.name}</p>
                            <div className="flex shrink-0 items-baseline gap-3">
                              <span className="text-xs tabular-nums text-muted">
                                ×{p.qtySold}
                              </span>
                              <span className="w-24 text-right text-sm font-semibold tabular-nums text-ink">
                                {fmtMoney(p.revenue)}
                              </span>
                            </div>
                          </div>
                          <div className="mt-1.5 h-1 overflow-hidden rounded-full bg-card-2">
                            <motion.div
                              className="h-full rounded-full"
                              style={{ background: SERIES[0] }}
                              initial={{ width: 0 }}
                              animate={{ width: `${pct}%` }}
                              transition={{ duration: 0.3, delay: i * 0.03, ease: 'easeOut' }}
                            />
                          </div>
                        </div>
                      </motion.div>
                    );
                  })}
                </AnimatePresence>
              </div>
            )}
          </Card>
        </motion.div>

        <motion.div {...sectionMotion(0.11)}>
          <Card className="h-full">
            <CardHeader title="Computer usage (14d)" sub="Sessions, hours and revenue per machine" />
            {usageLoading ? (
              <SkeletonRows rows={6} />
            ) : usageSorted.length === 0 ? (
              <EmptyState
                icon={Monitor}
                title="No usage recorded"
                sub="Start sessions on the floor to build up usage stats."
              />
            ) : (
              <div className="p-4 pt-2">
                <Table>
                  <thead>
                    <tr>
                      <Th>Computer</Th>
                      <Th className="text-right">Sessions</Th>
                      <Th className="text-right">Hours</Th>
                      <Th className="text-right">Revenue</Th>
                    </tr>
                  </thead>
                  <tbody>
                    {usageSorted.map((u, i) => (
                      <motion.tr
                        key={u.computerId}
                        initial={{ opacity: 0, y: 4 }}
                        animate={{ opacity: 1, y: 0 }}
                        transition={{ duration: 0.2, delay: i * 0.03 }}
                        className={cn(i === 0 && 'bg-accent/10')}
                      >
                        <Td className="font-medium text-ink">
                          <div className="flex items-center gap-2">
                            {u.name}
                            {i === 0 && <Badge tone="accent">Top earner</Badge>}
                          </div>
                        </Td>
                        <Td className="text-right tabular-nums">{u.sessions}</Td>
                        <Td className="text-right tabular-nums">{hoursLabel(u.minutes)}</Td>
                        <Td className="text-right font-medium tabular-nums text-ink">
                          {fmtMoney(u.revenue)}
                        </Td>
                      </motion.tr>
                    ))}
                  </tbody>
                </Table>
              </div>
            )}
          </Card>
        </motion.div>
      </div>

      {/* ---------- range summary ---------- */}
      <motion.div {...sectionMotion(0.14)} className="mt-6">
        <Card>
          <CardHeader
            title="Range summary"
            sub={
              summary
                ? `${fmtDate(summary.from)} → ${fmtDate(summary.to)}`
                : 'Totals for the selected period'
            }
            action={<ChipRow<RangePreset> options={PRESETS} value={preset} onChange={setPreset} />}
          />
          {summaryLoading ? (
            <SkeletonRows rows={4} />
          ) : !summary ? (
            <EmptyState
              icon={BarChart3}
              title="Summary unavailable"
              sub="Pick a range or hit refresh to try again."
            />
          ) : (
            <div className="p-4 pt-2">
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-5">
                {figures.map((f, i) => (
                  <motion.div
                    key={f.label}
                    initial={{ opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ duration: 0.2, delay: i * 0.03, ease: 'easeOut' }}
                    className={cn(
                      'rounded-xl border border-line bg-card-2 p-3',
                      f.highlight && 'border-accent/40 shadow-glow'
                    )}
                  >
                    <p className="text-[10px] font-medium uppercase tracking-wider text-muted">
                      {f.label}
                    </p>
                    <p className="mt-1 text-lg font-bold tabular-nums text-ink">{f.value}</p>
                    {f.sub && (
                      <p className="mt-0.5 text-[11px] tabular-nums text-muted">{f.sub}</p>
                    )}
                  </motion.div>
                ))}
              </div>

              {/* low stock */}
              <div className="mt-5 border-t border-line pt-4">
                <div className="mb-2 flex items-center gap-1.5">
                  <AlertTriangle size={13} className="text-warning" />
                  <p className="text-[10px] font-semibold uppercase tracking-wider text-muted">
                    Low stock
                  </p>
                </div>
                {today && today.lowStockProducts.length > 0 ? (
                  <div className="flex flex-wrap gap-1.5">
                    <AnimatePresence initial={false}>
                      {today.lowStockProducts.map((p) => (
                        <motion.span
                          key={p.id}
                          initial={{ opacity: 0, scale: 0.95 }}
                          animate={{ opacity: 1, scale: 1 }}
                          exit={{ opacity: 0, scale: 0.95 }}
                          transition={{ duration: 0.15 }}
                        >
                          <Badge tone="warning">
                            <AlertTriangle size={11} />
                            {p.name} — {p.stockQty} left (min {p.lowStockThreshold})
                          </Badge>
                        </motion.span>
                      ))}
                    </AnimatePresence>
                  </div>
                ) : (
                  <p className="text-xs text-muted">
                    All active products are above their low-stock thresholds.
                  </p>
                )}
              </div>
            </div>
          )}
        </Card>
      </motion.div>
    </>
  );
}
