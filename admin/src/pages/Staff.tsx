import { AnimatePresence, motion } from 'framer-motion';
import { Check, Copy, KeyRound, Pencil, Plus, ShieldCheck, UserRound, Wand2 } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { StaffRole, StaffUserDTO } from '@pancafe/shared';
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
  Select,
  SkeletonRows,
  Table,
  Td,
  Th,
  cn,
} from '../components/ui';
import { fmtDate } from '../lib/format';
import { useAuth } from '../store/auth';
import { toast } from '../store/toasts';

function errMsg(e: unknown): string | undefined {
  return e instanceof Error ? e.message : undefined;
}

const USERNAME_RE = /^[a-zA-Z0-9_.-]{3,32}$/;

function passwordIssue(pw: string): string | null {
  if (pw.length < 8) return 'At least 8 characters required';
  if (!/[a-zA-Z]/.test(pw) || !/[0-9]/.test(pw)) return 'Must contain both letters and numbers';
  return null;
}

/** 12-char alphanumeric password via crypto.getRandomValues (always letters + numbers). */
function generatePassword(): string {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  const buf = new Uint32Array(12);
  let out = '';
  do {
    crypto.getRandomValues(buf);
    out = '';
    for (const n of buf) out += chars.charAt(n % chars.length);
  } while (passwordIssue(out) !== null);
  return out;
}

function RoleBadge({ role }: { role: StaffRole }) {
  return role === 'ADMIN' ? (
    <Badge tone="accent">
      <ShieldCheck size={11} />
      Admin
    </Badge>
  ) : (
    <Badge tone="neutral">Cashier</Badge>
  );
}

function PasswordReveal({ password, note }: { password: string; note: string }) {
  const [copied, setCopied] = useState(false);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(password);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      toast('error', 'Copy failed', 'Select and copy the password manually');
    }
  };

  return (
    <div className="space-y-3">
      <div className="flex items-center gap-2 rounded-xl border border-accent/30 bg-card-2 px-3 py-2.5">
        <code className="flex-1 select-all font-mono text-sm font-semibold tracking-wider text-ink">
          {password}
        </code>
        <Button size="sm" variant="outline" icon={copied ? Check : Copy} onClick={() => void copy()}>
          {copied ? 'Copied' : 'Copy'}
        </Button>
      </div>
      <p className="rounded-xl border border-warning/30 bg-warning/10 px-3 py-2.5 text-xs leading-relaxed text-warning">
        {note} Hand it over securely — it is shown only once and never again.
      </p>
    </div>
  );
}

interface AddForm {
  username: string;
  displayName: string;
  role: StaffRole;
  password: string;
}

const EMPTY_ADD: AddForm = { username: '', displayName: '', role: 'CASHIER', password: '' };

interface AddErrors {
  username?: string;
  displayName?: string;
  password?: string;
}

export default function Staff() {
  const isAdmin = useAuth((s) => s.staff?.role === 'ADMIN');
  const myId = useAuth((s) => s.staff?.id);

  const [rows, setRows] = useState<StaffUserDTO[] | null>(null);
  const [loading, setLoading] = useState(true);
  const seqRef = useRef(0);
  const [busy, setBusy] = useState<string | null>(null);

  // add modal
  const [addOpen, setAddOpen] = useState(false);
  const [addForm, setAddForm] = useState<AddForm>(EMPTY_ADD);
  const [addErrors, setAddErrors] = useState<AddErrors>({});

  // edit modal
  const [editTarget, setEditTarget] = useState<StaffUserDTO | null>(null);
  const [editForm, setEditForm] = useState({ displayName: '', role: 'CASHIER' as StaffRole, active: true });
  const [editError, setEditError] = useState<string | null>(null);

  // reset-password modal
  const [resetTarget, setResetTarget] = useState<StaffUserDTO | null>(null);
  const [resetPassword, setResetPassword] = useState('');
  const [resetError, setResetError] = useState<string | null>(null);
  const [resetDone, setResetDone] = useState<string | null>(null);

  /* ---------- data ---------- */

  const load = useCallback(async (silent = false) => {
    const seq = ++seqRef.current;
    if (!silent) setLoading(true);
    try {
      const data = await api.get<StaffUserDTO[]>('/staff');
      if (seqRef.current === seq) setRows(data);
    } catch (e) {
      if (seqRef.current === seq) toast('error', 'Failed to load staff', errMsg(e));
    } finally {
      if (seqRef.current === seq && !silent) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  /* ---------- add ---------- */

  const openAdd = () => {
    setAddForm(EMPTY_ADD);
    setAddErrors({});
    setAddOpen(true);
  };

  const doCreate = async () => {
    const username = addForm.username.trim();
    const displayName = addForm.displayName.trim();
    const errors: AddErrors = {};
    if (!USERNAME_RE.test(username)) {
      errors.username = '3–32 characters: letters, digits, "_", "." or "-"';
    }
    if (!displayName) errors.displayName = 'Display name is required';
    const pwIssue = passwordIssue(addForm.password);
    if (pwIssue) errors.password = pwIssue;
    setAddErrors(errors);
    if (Object.keys(errors).length > 0) return;

    setBusy('create');
    try {
      await api.post('/staff', {
        username,
        displayName,
        role: addForm.role,
        password: addForm.password,
      });
      toast('success', 'Staff account created', `${displayName} (@${username})`);
      setAddOpen(false);
      await load(true);
    } catch (e) {
      toast('error', 'Failed to create staff account', errMsg(e));
    } finally {
      setBusy(null);
    }
  };

  /* ---------- edit ---------- */

  const openEdit = (s: StaffUserDTO) => {
    setEditTarget(s);
    setEditForm({ displayName: s.displayName, role: s.role, active: s.active });
    setEditError(null);
  };

  const doEdit = async () => {
    if (!editTarget) return;
    const displayName = editForm.displayName.trim();
    if (!displayName) {
      setEditError('Display name is required');
      return;
    }
    setEditError(null);
    setBusy('edit');
    try {
      await api.patch(`/staff/${editTarget.id}`, {
        displayName,
        role: editForm.role,
        active: editForm.active,
      });
      toast('success', 'Staff account updated', displayName);
      setEditTarget(null);
      await load(true);
    } catch (e) {
      // e.g. server 400 when trying to demote/deactivate yourself
      toast('error', 'Failed to update staff account', errMsg(e));
    } finally {
      setBusy(null);
    }
  };

  /* ---------- reset password ---------- */

  const openReset = (s: StaffUserDTO) => {
    setResetTarget(s);
    setResetPassword('');
    setResetError(null);
    setResetDone(null);
  };

  const closeReset = () => {
    setResetTarget(null);
    setResetPassword('');
    setResetError(null);
    setResetDone(null);
  };

  const doReset = async () => {
    if (!resetTarget) return;
    const issue = passwordIssue(resetPassword);
    if (issue) {
      setResetError(issue);
      return;
    }
    setResetError(null);
    setBusy('reset');
    try {
      await api.post(`/staff/${resetTarget.id}/reset-password`, { newPassword: resetPassword });
      setResetDone(resetPassword);
      toast('success', 'Password reset', `${resetTarget.displayName} must change it at next sign-in`);
      await load(true);
    } catch (e) {
      toast('error', 'Failed to reset password', errMsg(e));
    } finally {
      setBusy(null);
    }
  };

  /* ---------- render ---------- */

  return (
    <>
      <PageHeader
        title="Staff"
        sub="Operator accounts and access control"
        actions={
          isAdmin ? (
            <Button icon={Plus} onClick={openAdd}>
              Add staff
            </Button>
          ) : undefined
        }
      />

      {loading ? (
        <Card>
          <SkeletonRows rows={6} />
        </Card>
      ) : !rows || rows.length === 0 ? (
        <Card>
          <EmptyState
            icon={UserRound}
            title="No staff accounts"
            sub="Create accounts for the people who run the cafe floor."
            action={
              isAdmin ? (
                <Button size="sm" icon={Plus} onClick={openAdd}>
                  Add staff
                </Button>
              ) : undefined
            }
          />
        </Card>
      ) : (
        <motion.div
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.25, ease: 'easeOut' }}
        >
          <Table>
            <thead>
              <tr>
                <Th>Username</Th>
                <Th>Display name</Th>
                <Th>Role</Th>
                <Th>Status</Th>
                <Th>Created</Th>
                {isAdmin && <Th className="text-right">Actions</Th>}
              </tr>
            </thead>
            <tbody>
              <AnimatePresence initial={false}>
                {rows.map((s, i) => (
                  <motion.tr
                    key={s.id}
                    initial={{ opacity: 0, y: 6 }}
                    animate={{
                      opacity: 1,
                      y: 0,
                      transition: { duration: 0.2, delay: i * 0.03, ease: 'easeOut' },
                    }}
                    exit={{ opacity: 0, transition: { duration: 0.12 } }}
                    className={cn('transition-colors hover:bg-card-2/50', !s.active && 'opacity-50')}
                  >
                    <Td>
                      <span className="inline-flex items-center gap-2">
                        <span className="font-mono text-[13px] text-ink">{s.username}</span>
                        {s.id === myId && <Badge tone="info">you</Badge>}
                      </span>
                    </Td>
                    <Td className="font-medium text-ink">{s.displayName}</Td>
                    <Td>
                      <RoleBadge role={s.role} />
                    </Td>
                    <Td>
                      <span className="inline-flex flex-wrap items-center gap-1.5">
                        {s.active ? <Badge tone="good">Active</Badge> : <Badge tone="critical">Disabled</Badge>}
                        {s.mustChangePassword && (
                          <Badge tone="warning">
                            <KeyRound size={11} />
                            temp password
                          </Badge>
                        )}
                      </span>
                    </Td>
                    <Td className="whitespace-nowrap text-muted">{fmtDate(s.createdAt)}</Td>
                    {isAdmin && (
                      <Td className="text-right">
                        <span className="inline-flex items-center gap-1.5">
                          <Button size="sm" variant="ghost" icon={Pencil} onClick={() => openEdit(s)}>
                            Edit
                          </Button>
                          <Button size="sm" variant="outline" icon={KeyRound} onClick={() => openReset(s)}>
                            Reset password
                          </Button>
                        </span>
                      </Td>
                    )}
                  </motion.tr>
                ))}
              </AnimatePresence>
            </tbody>
          </Table>
        </motion.div>
      )}

      {/* ---------- add staff modal ---------- */}
      <Modal
        open={addOpen}
        onClose={() => setAddOpen(false)}
        title="Add staff account"
        footer={
          <>
            <Button variant="ghost" onClick={() => setAddOpen(false)}>
              Cancel
            </Button>
            <Button icon={Plus} loading={busy === 'create'} onClick={() => void doCreate()}>
              Create account
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <Field label="Username *" error={addErrors.username}>
            <Input
              autoFocus
              placeholder="cashier01"
              autoComplete="off"
              value={addForm.username}
              onChange={(e) => setAddForm((f) => ({ ...f, username: e.target.value }))}
            />
          </Field>
          <Field label="Display name *" error={addErrors.displayName}>
            <Input
              placeholder="Aisha Khan"
              value={addForm.displayName}
              onChange={(e) => setAddForm((f) => ({ ...f, displayName: e.target.value }))}
            />
          </Field>
          <Field label="Role">
            <Select
              value={addForm.role}
              onChange={(e) => setAddForm((f) => ({ ...f, role: e.target.value as StaffRole }))}
            >
              <option value="CASHIER">Cashier</option>
              <option value="ADMIN">Admin</option>
            </Select>
          </Field>
          <Field label="Password * (min 8 chars, letters + numbers)" error={addErrors.password}>
            <div className="flex gap-2">
              <Input
                type="text"
                className="font-mono"
                placeholder="••••••••"
                autoComplete="new-password"
                value={addForm.password}
                onChange={(e) => setAddForm((f) => ({ ...f, password: e.target.value }))}
                onKeyDown={(e) => e.key === 'Enter' && void doCreate()}
              />
              <Button
                type="button"
                variant="outline"
                icon={Wand2}
                className="shrink-0"
                onClick={() => setAddForm((f) => ({ ...f, password: generatePassword() }))}
              >
                Generate
              </Button>
            </div>
          </Field>
          <p className="text-xs text-muted">
            Share the password with the new staff member securely. They can change it after signing in.
          </p>
        </div>
      </Modal>

      {/* ---------- edit modal ---------- */}
      <Modal
        open={editTarget !== null}
        onClose={() => setEditTarget(null)}
        title={editTarget ? `Edit — @${editTarget.username}` : 'Edit staff'}
        footer={
          <>
            <Button variant="ghost" onClick={() => setEditTarget(null)}>
              Cancel
            </Button>
            <Button icon={Pencil} loading={busy === 'edit'} onClick={() => void doEdit()}>
              Save changes
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <Field label="Display name *" error={editError}>
            <Input
              autoFocus
              value={editForm.displayName}
              onChange={(e) => setEditForm((f) => ({ ...f, displayName: e.target.value }))}
              onKeyDown={(e) => e.key === 'Enter' && void doEdit()}
            />
          </Field>
          <Field label="Role">
            <Select
              value={editForm.role}
              onChange={(e) => setEditForm((f) => ({ ...f, role: e.target.value as StaffRole }))}
            >
              <option value="CASHIER">Cashier</option>
              <option value="ADMIN">Admin</option>
            </Select>
          </Field>
          <label className="flex cursor-pointer items-center gap-2.5 rounded-xl border border-line bg-card-2 px-3 py-2.5">
            <input
              type="checkbox"
              className="h-4 w-4 accent-accent"
              checked={editForm.active}
              onChange={(e) => setEditForm((f) => ({ ...f, active: e.target.checked }))}
            />
            <span className="text-sm text-ink-2">Account is active</span>
          </label>
          {!editForm.active && (
            <p className="text-xs text-muted">A disabled account can no longer sign in to the dashboard.</p>
          )}
          {editTarget?.id === myId && (
            <p className="text-xs text-warning">
              This is your own account — the server will reject removing your admin role or disabling yourself.
            </p>
          )}
        </div>
      </Modal>

      {/* ---------- reset password modal ---------- */}
      <Modal
        open={resetTarget !== null}
        onClose={closeReset}
        title={resetTarget ? `Reset password — @${resetTarget.username}` : 'Reset password'}
        footer={
          resetDone === null ? (
            <>
              <Button variant="ghost" onClick={closeReset}>
                Cancel
              </Button>
              <Button icon={KeyRound} loading={busy === 'reset'} onClick={() => void doReset()}>
                Reset password
              </Button>
            </>
          ) : (
            <Button icon={Check} onClick={closeReset}>
              Done
            </Button>
          )
        }
      >
        {resetDone === null ? (
          <div className="space-y-3">
            <Field label="New password * (min 8 chars, letters + numbers)" error={resetError}>
              <div className="flex gap-2">
                <Input
                  autoFocus
                  type="text"
                  className="font-mono"
                  placeholder="Type or generate"
                  autoComplete="new-password"
                  value={resetPassword}
                  onChange={(e) => setResetPassword(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && void doReset()}
                />
                <Button
                  type="button"
                  variant="outline"
                  icon={Wand2}
                  className="shrink-0"
                  onClick={() => {
                    setResetPassword(generatePassword());
                    setResetError(null);
                  }}
                />
              </div>
            </Field>
            <p className="text-xs text-muted">
              {resetTarget?.displayName} will be forced to choose a new password at their next sign-in.
            </p>
          </div>
        ) : (
          <PasswordReveal
            password={resetDone}
            note={`Temporary password set for ${resetTarget?.displayName ?? 'the staff member'}.`}
          />
        )}
      </Modal>
    </>
  );
}
