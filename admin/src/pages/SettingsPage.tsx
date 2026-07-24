import { motion } from 'framer-motion';
import { Cpu, Save, Settings2, ShieldCheck } from 'lucide-react';
import { useEffect, useState } from 'react';
import {
  Badge,
  Button,
  Card,
  CardHeader,
  EmptyState,
  Field,
  Input,
  PageHeader,
  Select,
  SkeletonRows,
} from '../components/ui';
import { useAuth } from '../store/auth';
import { useSettings } from '../store/settings';
import { toast } from '../store/toasts';

function errMsg(e: unknown): string | undefined {
  return e instanceof Error ? e.message : undefined;
}

interface SettingsForm {
  cafeName: string;
  currency: string;
  currencySymbol: string;
  language: string;
  sessionWarningMinutes: string;
}

type FormErrors = Partial<Record<keyof SettingsForm, string>>;

const LANGUAGES: { value: string; label: string }[] = [
  { value: 'en', label: 'English' },
  { value: 'ur', label: 'اردو' },
];

export default function SettingsPage() {
  const isAdmin = useAuth((s) => s.staff?.role === 'ADMIN');
  const settings = useSettings((s) => s.settings);
  const load = useSettings((s) => s.load);
  const save = useSettings((s) => s.save);

  const [form, setForm] = useState<SettingsForm | null>(null);
  const [errors, setErrors] = useState<FormErrors>({});
  const [saving, setSaving] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const run = async () => {
      setLoadFailed(false);
      try {
        await load();
      } catch (e) {
        if (cancelled) return;
        // Only a hard failure if nothing was preloaded by the layout
        if (!useSettings.getState().settings) setLoadFailed(true);
        toast('error', 'Failed to load settings', errMsg(e));
      }
    };
    void run();
    return () => {
      cancelled = true;
    };
  }, [load]);

  // initialise the form once, from whichever load finished first
  useEffect(() => {
    if (settings && !form) {
      setForm({
        cafeName: settings.cafeName,
        currency: settings.currency,
        currencySymbol: settings.currencySymbol,
        language: settings.language,
        sessionWarningMinutes: String(settings.sessionWarningMinutes),
      });
    }
  }, [settings, form]);

  const setField = (key: keyof SettingsForm, value: string) => {
    setForm((f) => (f ? { ...f, [key]: value } : f));
    setErrors((e) => (e[key] ? { ...e, [key]: undefined } : e));
  };

  const submit = async () => {
    if (!form) return;
    const next: FormErrors = {};
    const mins = Number(form.sessionWarningMinutes);
    if (!form.cafeName.trim()) next.cafeName = 'Cafe name is required';
    if (!form.currency.trim()) next.currency = 'Required';
    if (!form.currencySymbol.trim()) next.currencySymbol = 'Required';
    if (!Number.isInteger(mins) || mins < 1 || mins > 60) {
      next.sessionWarningMinutes = 'Enter a whole number between 1 and 60';
    }
    setErrors(next);
    if (Object.values(next).some(Boolean)) return;

    setSaving(true);
    try {
      await save({
        cafeName: form.cafeName.trim(),
        currency: form.currency.trim().toUpperCase(),
        currencySymbol: form.currencySymbol.trim(),
        language: form.language,
        sessionWarningMinutes: mins,
      });
      toast('success', 'Settings saved', 'Changes apply across the dashboard immediately');
    } catch (e) {
      toast('error', 'Failed to save settings', errMsg(e));
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <PageHeader
        title="Settings"
        sub="Branding, currency and session behaviour for the whole cafe"
      />

      <div className="mx-auto max-w-xl space-y-5">
        <motion.div
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.25, ease: 'easeOut' }}
        >
          <Card glow>
            <CardHeader
              title="Cafe settings"
              sub="These values are used everywhere — receipts, lock screens and reports"
            />

            {loadFailed && !form ? (
              <EmptyState
                icon={Settings2}
                title="Couldn't load settings"
                sub="The server didn't respond. Check your connection and try again."
                action={
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      setLoadFailed(false);
                      load().catch((e: unknown) => {
                        setLoadFailed(true);
                        toast('error', 'Failed to load settings', errMsg(e));
                      });
                    }}
                  >
                    Retry
                  </Button>
                }
              />
            ) : !form ? (
              <SkeletonRows rows={6} />
            ) : (
              <div className="space-y-4 px-4 pb-4 pt-2">
                <Field label="Cafe name" error={errors.cafeName}>
                  <Input
                    value={form.cafeName}
                    onChange={(e) => setField('cafeName', e.target.value)}
                    placeholder="PanCafe"
                    maxLength={60}
                  />
                </Field>

                <div className="grid grid-cols-2 gap-3">
                  <Field label="Currency code" error={errors.currency}>
                    <Input
                      value={form.currency}
                      onChange={(e) => setField('currency', e.target.value)}
                      placeholder="PKR"
                      maxLength={8}
                    />
                  </Field>
                  <Field label="Currency symbol" error={errors.currencySymbol}>
                    <Input
                      value={form.currencySymbol}
                      onChange={(e) => setField('currencySymbol', e.target.value)}
                      placeholder="Rs"
                      maxLength={8}
                    />
                  </Field>
                </div>

                <Field label="Language">
                  <Select
                    value={form.language}
                    onChange={(e) => setField('language', e.target.value)}
                  >
                    {LANGUAGES.map((l) => (
                      <option key={l.value} value={l.value}>
                        {l.label}
                      </option>
                    ))}
                  </Select>
                </Field>

                <Field label="Session warning (minutes)" error={errors.sessionWarningMinutes}>
                  <Input
                    type="number"
                    min={1}
                    max={60}
                    step={1}
                    value={form.sessionWarningMinutes}
                    onChange={(e) => setField('sessionWarningMinutes', e.target.value)}
                  />
                  <span className="mt-1 block text-xs text-muted">
                    Customers are warned this many minutes before time runs out
                  </span>
                </Field>

                <div>
                  <span className="mb-1.5 block text-xs font-medium text-ink-2">Theme</span>
                  <div className="flex h-10 items-center">
                    <span
                      aria-disabled="true"
                      title="The theme is fixed in this version"
                      className="inline-flex cursor-not-allowed select-none items-center gap-2 rounded-full border border-accent/30 bg-accent/10 px-3 py-1.5 text-xs font-medium text-accent opacity-60"
                    >
                      <span className="h-2 w-2 rounded-full bg-accent shadow-glow" />
                      neon-dark
                    </span>
                  </div>
                  <span className="mt-1 block text-xs text-muted">
                    The neon dark theme is fixed in this version
                  </span>
                </div>

                {isAdmin && (
                  <div className="flex justify-end border-t border-line pt-4">
                    <Button icon={Save} loading={saving} onClick={() => void submit()}>
                      Save changes
                    </Button>
                  </div>
                )}
              </div>
            )}
          </Card>
        </motion.div>

        <motion.div
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.25, ease: 'easeOut', delay: 0.06 }}
        >
          <Card>
            <CardHeader title="About" />
            <div className="px-4 pb-4 pt-1">
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-accent/15 shadow-glow">
                    <Cpu size={18} className="text-accent" />
                  </div>
                  <div>
                    <p className="text-sm font-semibold text-ink">PanCafe Pro</p>
                    <p className="text-xs text-muted">Internet cafe control center</p>
                  </div>
                </div>
                <Badge tone="accent">v0.1.0</Badge>
              </div>
              <p className="mt-3 flex items-start gap-1.5 text-xs text-muted">
                <ShieldCheck size={14} className="mt-px shrink-0 text-good" />
                All staff actions are recorded in the audit log for accountability.
              </p>
            </div>
          </Card>
        </motion.div>
      </div>
    </>
  );
}
