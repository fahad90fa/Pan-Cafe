import { AnimatePresence, motion } from 'framer-motion';
import { Loader2, X, type LucideIcon } from 'lucide-react';
import clsx from 'clsx';
import type { ButtonHTMLAttributes, InputHTMLAttributes, ReactNode, SelectHTMLAttributes } from 'react';

export const cn = clsx;

/* ---------- Card ---------- */

export function Card({
  className,
  children,
  glow = false,
}: {
  className?: string;
  children: ReactNode;
  glow?: boolean;
}) {
  return (
    <div
      className={cn(
        'rounded-2xl border border-line bg-card',
        glow && 'shadow-glow',
        className
      )}
    >
      {children}
    </div>
  );
}

export function CardHeader({
  title,
  sub,
  action,
  className,
}: {
  title: ReactNode;
  sub?: ReactNode;
  action?: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn('flex items-start justify-between gap-3 p-4 pb-2', className)}>
      <div>
        <h3 className="text-sm font-semibold tracking-wide text-ink">{title}</h3>
        {sub && <p className="mt-0.5 text-xs text-muted">{sub}</p>}
      </div>
      {action}
    </div>
  );
}

/* ---------- PageHeader ---------- */

export function PageHeader({
  title,
  sub,
  actions,
}: {
  title: string;
  sub?: string;
  actions?: ReactNode;
}) {
  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.25, ease: 'easeOut' }}
      className="mb-6 flex flex-wrap items-end justify-between gap-3"
    >
      <div>
        <h1 className="text-xl font-bold tracking-tight text-ink">{title}</h1>
        {sub && <p className="mt-1 text-sm text-muted">{sub}</p>}
      </div>
      {actions && <div className="flex items-center gap-2">{actions}</div>}
    </motion.div>
  );
}

/* ---------- Button ---------- */

type ButtonVariant = 'primary' | 'outline' | 'ghost' | 'danger';

export function Button({
  variant = 'primary',
  size = 'md',
  loading = false,
  icon: Icon,
  className,
  children,
  disabled,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: ButtonVariant;
  size?: 'sm' | 'md';
  loading?: boolean;
  icon?: LucideIcon;
}) {
  const base =
    'inline-flex items-center justify-center gap-1.5 rounded-xl font-medium transition-all duration-150 disabled:opacity-45 disabled:pointer-events-none select-none';
  const sizes = size === 'sm' ? 'h-8 px-3 text-xs' : 'h-10 px-4 text-sm';
  const variants: Record<ButtonVariant, string> = {
    primary:
      'bg-accent/15 text-accent border border-accent/40 hover:bg-accent/25 hover:shadow-glow active:scale-[0.98]',
    outline: 'border border-line text-ink-2 hover:border-accent/40 hover:text-ink active:scale-[0.98]',
    ghost: 'text-ink-2 hover:bg-card-2 hover:text-ink active:scale-[0.98]',
    danger:
      'bg-critical/15 text-[#ff8f8f] border border-critical/40 hover:bg-critical/25 active:scale-[0.98]',
  };
  return (
    <button className={cn(base, sizes, variants[variant], className)} disabled={disabled || loading} {...rest}>
      {loading ? <Loader2 size={size === 'sm' ? 13 : 15} className="animate-spin" /> : Icon && <Icon size={size === 'sm' ? 13 : 15} />}
      {children}
    </button>
  );
}

/* ---------- Inputs ---------- */

export function Field({
  label,
  error,
  children,
  className,
}: {
  label?: string;
  error?: string | null;
  children: ReactNode;
  className?: string;
}) {
  return (
    <label className={cn('block', className)}>
      {label && <span className="mb-1.5 block text-xs font-medium text-ink-2">{label}</span>}
      {children}
      {error && <span className="mt-1 block text-xs text-[#ff8f8f]">{error}</span>}
    </label>
  );
}

const inputClass =
  'w-full h-10 rounded-xl border border-line bg-card-2 px-3 text-sm text-ink placeholder:text-muted focus:border-accent/50 transition-colors';

export function Input(props: InputHTMLAttributes<HTMLInputElement>) {
  return <input {...props} className={cn(inputClass, props.className)} />;
}

export function Select(props: SelectHTMLAttributes<HTMLSelectElement>) {
  return <select {...props} className={cn(inputClass, 'appearance-none', props.className)} />;
}

/* ---------- Badge ---------- */

type BadgeTone = 'neutral' | 'accent' | 'good' | 'warning' | 'critical' | 'info';

export function Badge({ tone = 'neutral', children }: { tone?: BadgeTone; children: ReactNode }) {
  const tones: Record<BadgeTone, string> = {
    neutral: 'bg-card-2 text-ink-2 border-line',
    accent: 'bg-accent/10 text-accent border-accent/30',
    good: 'bg-good/10 text-[#4ade80] border-good/30',
    warning: 'bg-warning/10 text-warning border-warning/30',
    critical: 'bg-critical/10 text-[#ff8f8f] border-critical/30',
    info: 'bg-s1/10 text-[#7db4f0] border-s1/30',
  };
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium',
        tones[tone]
      )}
    >
      {children}
    </span>
  );
}

/* ---------- StatTile (dataviz stat tile) ---------- */

export function StatTile({
  label,
  value,
  sub,
  icon: Icon,
  accent = false,
}: {
  label: string;
  value: ReactNode;
  sub?: ReactNode;
  icon?: LucideIcon;
  accent?: boolean;
}) {
  return (
    <Card className={cn('p-4', accent && 'border-accent/30 shadow-glow')}>
      <div className="flex items-center justify-between">
        <span className="text-xs font-medium uppercase tracking-wider text-muted">{label}</span>
        {Icon && <Icon size={16} className={accent ? 'text-accent' : 'text-muted'} />}
      </div>
      <div className="mt-2 text-2xl font-bold text-ink">{value}</div>
      {sub && <div className="mt-1 text-xs text-muted">{sub}</div>}
    </Card>
  );
}

/* ---------- Modal ---------- */

export function Modal({
  open,
  onClose,
  title,
  children,
  footer,
  wide = false,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  children: ReactNode;
  footer?: ReactNode;
  wide?: boolean;
}) {
  return (
    <AnimatePresence>
      {open && (
        <motion.div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) onClose();
          }}
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.95, y: 12 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.95, y: 12 }}
            transition={{ duration: 0.18, ease: 'easeOut' }}
            className={cn(
              'w-full rounded-2xl border border-line bg-card shadow-glow',
              wide ? 'max-w-2xl' : 'max-w-md'
            )}
          >
            <div className="flex items-center justify-between border-b border-line px-5 py-3.5">
              <h3 className="text-sm font-semibold text-ink">{title}</h3>
              <button onClick={onClose} className="rounded-lg p-1 text-muted hover:bg-card-2 hover:text-ink">
                <X size={16} />
              </button>
            </div>
            <div className="max-h-[70vh] overflow-y-auto px-5 py-4">{children}</div>
            {footer && <div className="flex justify-end gap-2 border-t border-line px-5 py-3.5">{footer}</div>}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

/* ---------- Table ---------- */

export function Table({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div className={cn('overflow-x-auto rounded-2xl border border-line', className)}>
      <table className="w-full text-sm">{children}</table>
    </div>
  );
}

export function Th({ children, className }: { children?: ReactNode; className?: string }) {
  return (
    <th
      className={cn(
        'whitespace-nowrap border-b border-line bg-card-2 px-4 py-2.5 text-left text-[11px] font-semibold uppercase tracking-wider text-muted',
        className
      )}
    >
      {children}
    </th>
  );
}

export function Td({ children, className }: { children?: ReactNode; className?: string }) {
  return <td className={cn('border-b border-line/50 px-4 py-2.5 text-ink-2', className)}>{children}</td>;
}

/* ---------- misc ---------- */

export function Spinner({ className }: { className?: string }) {
  return <Loader2 className={cn('animate-spin text-accent', className)} size={20} />;
}

export function EmptyState({
  icon: Icon,
  title,
  sub,
  action,
}: {
  icon?: LucideIcon;
  title: string;
  sub?: string;
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 py-14 text-center">
      {Icon && <Icon size={28} className="text-muted" />}
      <p className="text-sm font-medium text-ink-2">{title}</p>
      {sub && <p className="max-w-xs text-xs text-muted">{sub}</p>}
      {action && <div className="mt-2">{action}</div>}
    </div>
  );
}

export function SkeletonRows({ rows = 4, className }: { rows?: number; className?: string }) {
  return (
    <div className={cn('space-y-2 p-4', className)}>
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="skeleton h-9 w-full" />
      ))}
    </div>
  );
}
