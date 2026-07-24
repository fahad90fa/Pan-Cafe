import { motion } from 'framer-motion';
import { Cpu, KeyRound, User } from 'lucide-react';
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../store/auth';
import { Button, Field, Input } from '../components/ui';

export default function Login() {
  const { login } = useAuth();
  const navigate = useNavigate();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    if (!username || !password) return;
    setBusy(true);
    setError(null);
    try {
      await login(username, password);
      navigate('/', { replace: true });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Sign-in failed');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex h-full items-center justify-center p-4">
      <motion.div
        initial={{ opacity: 0, y: 16, scale: 0.98 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        transition={{ duration: 0.35, ease: 'easeOut' }}
        className="w-full max-w-sm"
      >
        <div className="mb-8 flex flex-col items-center gap-3">
          <motion.div
            animate={{ boxShadow: ['0 0 24px rgba(34,211,238,0.15)', '0 0 40px rgba(34,211,238,0.4)', '0 0 24px rgba(34,211,238,0.15)'] }}
            transition={{ duration: 3, repeat: Infinity, ease: 'easeInOut' }}
            className="flex h-16 w-16 items-center justify-center rounded-2xl border border-accent/30 bg-accent/10"
          >
            <Cpu size={30} className="text-accent" />
          </motion.div>
          <div className="text-center">
            <h1 className="text-2xl font-bold tracking-tight text-ink">PanCafe Pro</h1>
            <p className="mt-1 text-xs font-medium uppercase tracking-[0.25em] text-accent/80">
              Cafe Control Center
            </p>
          </div>
        </div>

        <div className="rounded-2xl border border-line bg-card p-6 shadow-glow">
          <div className="space-y-4">
            <Field label="Username">
              <div className="relative">
                <User size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
                <Input
                  className="pl-9"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  autoFocus
                  autoComplete="username"
                  placeholder="admin"
                />
              </div>
            </Field>
            <Field label="Password" error={error}>
              <div className="relative">
                <KeyRound size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
                <Input
                  className="pl-9"
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && void submit()}
                  autoComplete="current-password"
                  placeholder="••••••••"
                />
              </div>
            </Field>
            <Button className="w-full" loading={busy} onClick={() => void submit()}>
              Sign in
            </Button>
          </div>
        </div>

        <p className="mt-6 text-center text-[11px] text-muted">
          Staff access only — every action is audit-logged.
        </p>
      </motion.div>
    </div>
  );
}
