import { AnimatePresence, motion } from 'framer-motion';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  ClipboardList,
  Coffee,
  Cpu,
  History,
  Info,
  LayoutGrid,
  LogOut,
  MonitorPlay,
  Settings as SettingsIcon,
  ShieldCheck,
  ShoppingCart,
  Tags,
  Users,
  Wallet,
  XCircle,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { NavLink, Outlet, useLocation } from 'react-router-dom';
import { EV_SESSION_WARNING, EV_STOCK_LOW } from '@pancafe/shared';
import { onSocket } from '../api/socket';
import { useAuth } from '../store/auth';
import { useSettings } from '../store/settings';
import { useToasts, toast, type Toast } from '../store/toasts';
import { Button, Field, Input, Modal, cn } from './ui';

const NAV = [
  { to: '/', label: 'Floor Map', icon: LayoutGrid, end: true },
  { to: '/monitoring', label: 'Monitoring', icon: MonitorPlay },
  { to: '/sessions', label: 'Sessions', icon: History },
  { to: '/members', label: 'Members', icon: Users },
  { to: '/pos', label: 'Point of Sale', icon: ShoppingCart },
  { to: '/shifts', label: 'Shifts', icon: Wallet },
  { to: '/reports', label: 'Reports', icon: Activity, admin: true },
  { to: '/tariffs', label: 'Tariffs', icon: Tags, admin: true },
  { to: '/staff', label: 'Staff', icon: ShieldCheck, admin: true },
  { to: '/audit', label: 'Audit Log', icon: ClipboardList, admin: true },
  { to: '/settings', label: 'Settings', icon: SettingsIcon, admin: true },
];

function ToastItem({ t }: { t: Toast }) {
  const { dismiss } = useToasts();
  const icons = {
    info: <Info size={15} className="text-s1" />,
    success: <CheckCircle2 size={15} className="text-good" />,
    warning: <AlertTriangle size={15} className="text-warning" />,
    error: <XCircle size={15} className="text-critical" />,
  } as const;
  return (
    <motion.div
      layout
      initial={{ opacity: 0, x: 40 }}
      animate={{ opacity: 1, x: 0 }}
      exit={{ opacity: 0, x: 40 }}
      className="pointer-events-auto flex w-80 items-start gap-2.5 rounded-xl border border-line bg-card p-3 shadow-glow"
      onClick={() => dismiss(t.id)}
    >
      {icons[t.tone]}
      <div className="min-w-0">
        <p className="text-xs font-semibold text-ink">{t.title}</p>
        {t.message && <p className="mt-0.5 text-xs text-muted">{t.message}</p>}
      </div>
    </motion.div>
  );
}

function ForcePasswordChange() {
  const { changePassword } = useAuth();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    setError(null);
    if (next !== confirm) return setError('New passwords do not match');
    setBusy(true);
    try {
      await changePassword(current, next);
      toast('success', 'Password updated');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to change password');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal open onClose={() => undefined} title="Set a new password">
      <p className="mb-4 text-xs text-muted">
        For security you must replace the temporary password before continuing.
      </p>
      <div className="space-y-3">
        <Field label="Current password">
          <Input type="password" value={current} onChange={(e) => setCurrent(e.target.value)} autoFocus />
        </Field>
        <Field label="New password (min 8 chars, letters + numbers)">
          <Input type="password" value={next} onChange={(e) => setNext(e.target.value)} />
        </Field>
        <Field label="Confirm new password" error={error}>
          <Input
            type="password"
            value={confirm}
            onChange={(e) => setConfirm(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && void submit()}
          />
        </Field>
        <Button className="w-full" loading={busy} onClick={() => void submit()}>
          Update password
        </Button>
      </div>
    </Modal>
  );
}

export default function Layout() {
  const { staff, logout } = useAuth();
  const { settings, load } = useSettings();
  const { toasts } = useToasts();
  const location = useLocation();

  useEffect(() => {
    void load();
  }, [load]);

  // global realtime notifications
  useEffect(() => {
    const offWarn = onSocket<{ computerName: string; remainingSeconds: number }>(
      EV_SESSION_WARNING,
      (p) =>
        toast(
          'warning',
          `${p.computerName} — time almost up`,
          `${Math.max(1, Math.round(p.remainingSeconds / 60))} minutes remaining`
        )
    );
    const offStock = onSocket<{ name: string; stockQty: number }>(EV_STOCK_LOW, (p) =>
      toast('warning', 'Low stock', `${p.name}: ${p.stockQty} left`)
    );
    return () => {
      offWarn();
      offStock();
    };
  }, []);

  const isAdmin = staff?.role === 'ADMIN';

  return (
    <div className="flex h-full">
      {/* sidebar */}
      <aside className="flex w-56 shrink-0 flex-col border-r border-line bg-card/60 backdrop-blur">
        <div className="flex items-center gap-2.5 px-5 py-5">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-accent/15 shadow-glow">
            <Cpu size={18} className="text-accent" />
          </div>
          <div>
            <p className="text-sm font-bold leading-tight tracking-wide text-ink">
              {settings?.cafeName ?? 'PanCafe Pro'}
            </p>
            <p className="text-[10px] font-medium uppercase tracking-widest text-accent/80">
              Control Center
            </p>
          </div>
        </div>
        <nav className="flex-1 space-y-0.5 overflow-y-auto px-3 py-2">
          {NAV.filter((n) => !n.admin || isAdmin).map((n) => (
            <NavLink
              key={n.to}
              to={n.to}
              end={n.end}
              className={({ isActive }) =>
                cn(
                  'group relative flex items-center gap-2.5 rounded-xl px-3 py-2 text-[13px] font-medium transition-colors',
                  isActive ? 'text-accent' : 'text-ink-2 hover:bg-card-2 hover:text-ink'
                )
              }
            >
              {({ isActive }) => (
                <>
                  {isActive && (
                    <motion.span
                      layoutId="nav-glow"
                      className="absolute inset-0 rounded-xl border border-accent/30 bg-accent/10"
                      transition={{ type: 'spring', stiffness: 400, damping: 32 }}
                    />
                  )}
                  <n.icon size={16} className="relative" />
                  <span className="relative">{n.label}</span>
                </>
              )}
            </NavLink>
          ))}
        </nav>
        <div className="border-t border-line p-3">
          <div className="flex items-center justify-between rounded-xl bg-card-2 px-3 py-2.5">
            <div className="min-w-0">
              <p className="truncate text-xs font-semibold text-ink">{staff?.displayName}</p>
              <p className="text-[10px] uppercase tracking-wider text-muted">{staff?.role}</p>
            </div>
            <button
              title="Sign out"
              onClick={() => void logout()}
              className="rounded-lg p-1.5 text-muted transition-colors hover:bg-critical/15 hover:text-[#ff8f8f]"
            >
              <LogOut size={15} />
            </button>
          </div>
        </div>
      </aside>

      {/* main */}
      <main className="min-w-0 flex-1 overflow-y-auto">
        <AnimatePresence mode="wait">
          <motion.div
            key={location.pathname}
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            transition={{ duration: 0.15, ease: 'easeOut' }}
            className="mx-auto max-w-7xl p-6"
          >
            <Outlet />
          </motion.div>
        </AnimatePresence>
      </main>

      {/* toasts */}
      <div className="pointer-events-none fixed right-4 top-4 z-[60] space-y-2">
        <AnimatePresence>
          {toasts.map((t) => (
            <ToastItem key={t.id} t={t} />
          ))}
        </AnimatePresence>
      </div>

      {staff?.mustChangePassword && <ForcePasswordChange />}
      {/* decorative bottom brand mark */}
      <Coffee className="pointer-events-none fixed bottom-3 right-3 text-line" size={18} />
    </div>
  );
}
