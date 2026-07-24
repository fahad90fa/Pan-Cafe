import { AnimatePresence, motion } from 'framer-motion';
import {
  Camera,
  Lock,
  LockOpen,
  MessageSquare,
  Monitor,
  MonitorOff,
  Power,
  RotateCcw,
  Send,
  Snowflake,
  Sun,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { EV_COMPUTERS_CHANGED, EV_SCREENSHOT_READY, type ComputerDTO } from '@pancafe/shared';
import { api, ApiClientError } from '../api/client';
import { onSocket } from '../api/socket';
import { useAuth } from '../store/auth';
import { toast } from '../store/toasts';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  Field,
  Input,
  Modal,
  PageHeader,
  Spinner,
  cn,
} from '../components/ui';

interface ScreenshotFrame {
  computerId: string;
  dataUrl: string;
  capturedAt: string;
}

type RemoteType =
  | 'LOCK'
  | 'UNLOCK'
  | 'MESSAGE'
  | 'RESTART'
  | 'SHUTDOWN'
  | 'MUTE'
  | 'UNMUTE'
  | 'FREEZE_INPUT'
  | 'UNFREEZE_INPUT';

const REFRESH_MS = 6000;

export default function Monitoring() {
  const isAdmin = useAuth((s) => s.staff?.role === 'ADMIN');
  const [computers, setComputers] = useState<ComputerDTO[] | null>(null);
  const [frames, setFrames] = useState<Record<string, ScreenshotFrame>>({});
  const [live, setLive] = useState(true);
  const [zoomId, setZoomId] = useState<string | null>(null);
  const [msgTarget, setMsgTarget] = useState<ComputerDTO | null>(null);
  const [msgText, setMsgText] = useState('');
  const [broadcastMsg, setBroadcastMsg] = useState<string | null>(null);
  const liveRef = useRef(live);
  liveRef.current = live;

  const load = useCallback(async () => {
    try {
      const rows = await api.get<ComputerDTO[]>('/computers');
      setComputers(rows);
    } catch {
      toast('error', 'Could not load computers');
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => onSocket(EV_COMPUTERS_CHANGED, () => void load()), [load]);

  // Receive relayed screenshot frames.
  useEffect(
    () =>
      onSocket<ScreenshotFrame>(EV_SCREENSHOT_READY, (f) => {
        if (f?.dataUrl) setFrames((prev) => ({ ...prev, [f.computerId]: f }));
      }),
    []
  );

  const onlineIds = useMemo(
    () => (computers ?? []).filter((c) => c.status !== 'OFFLINE' && c.enrolled).map((c) => c.id),
    [computers]
  );

  // Poll screenshots for every online agent while "live" is on.
  useEffect(() => {
    if (!live || onlineIds.length === 0) return;
    let cancelled = false;
    const requestAll = () => {
      if (cancelled || !liveRef.current) return;
      for (const id of onlineIds) {
        api.post(`/remote/${id}/screenshot`, { maxWidth: 480 }).catch(() => undefined);
      }
    };
    requestAll();
    const t = setInterval(requestAll, REFRESH_MS);
    return () => {
      cancelled = true;
      clearInterval(t);
    };
  }, [live, onlineIds]);

  const sendCommand = useCallback(async (computerId: string, type: RemoteType, message?: string) => {
    try {
      await api.post(`/remote/${computerId}/command`, {
        type,
        ...(message ? { message } : {}),
      });
      toast('success', `${type.replace('_', ' ').toLowerCase()} sent`);
    } catch (e) {
      toast('error', e instanceof ApiClientError ? e.message : 'Command failed');
    }
  }, []);

  const broadcast = useCallback(
    async (type: 'LOCK' | 'UNLOCK' | 'MESSAGE' | 'MUTE' | 'SCREENSHOT', message?: string) => {
      try {
        const res = await api.post<{ sent: number }>('/remote/broadcast', {
          type,
          ...(type === 'LOCK' ? { onlyIdle: true } : {}),
          ...(message ? { message } : {}),
        });
        toast('success', `Broadcast sent to ${res.sent} PC${res.sent === 1 ? '' : 's'}`);
      } catch (e) {
        toast('error', e instanceof ApiClientError ? e.message : 'Broadcast failed');
      }
    },
    []
  );

  // The operator desktop tray fires this to lock every idle station.
  useEffect(() => {
    const handler = () => void broadcast('LOCK');
    window.addEventListener('pancafe:lock-all-idle', handler);
    return () => window.removeEventListener('pancafe:lock-all-idle', handler);
  }, [broadcast]);

  if (!computers) {
    return (
      <div className="flex h-64 items-center justify-center">
        <Spinner className="h-7 w-7" />
      </div>
    );
  }

  const monitored = computers.filter((c) => c.enrolled);
  const zoomComputer = zoomId ? computers.find((c) => c.id === zoomId) : null;
  const zoomFrame = zoomId ? frames[zoomId] : null;

  return (
    <div>
      <PageHeader
        title="Monitoring"
        sub="Live screens of every station — click a screen to enlarge"
        actions={
          <div className="flex items-center gap-2">
            <Button
              size="sm"
              variant={live ? 'primary' : 'outline'}
              icon={live ? Monitor : MonitorOff}
              onClick={() => setLive((v) => !v)}
            >
              {live ? 'Live' : 'Paused'}
            </Button>
            {isAdmin && (
              <>
                <Button size="sm" variant="outline" icon={Camera} onClick={() => void broadcast('SCREENSHOT')}>
                  Refresh all
                </Button>
                <Button size="sm" variant="outline" icon={MessageSquare} onClick={() => setBroadcastMsg('')}>
                  Message all
                </Button>
                <Button size="sm" variant="outline" icon={Lock} onClick={() => void broadcast('LOCK')}>
                  Lock idle
                </Button>
              </>
            )}
          </div>
        }
      />

      {monitored.length === 0 ? (
        <EmptyState
          icon={MonitorOff}
          title="No stations enrolled yet"
          sub="Install the agent on your customer PCs and enroll them from the Floor Map to see live screens here."
        />
      ) : (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          <AnimatePresence>
            {monitored.map((c, i) => {
              const frame = frames[c.id];
              const online = c.status !== 'OFFLINE';
              return (
                <motion.div
                  key={c.id}
                  layout
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0 }}
                  transition={{ duration: 0.2, delay: Math.min(i * 0.03, 0.3) }}
                >
                  <Card className="overflow-hidden">
                    <button
                      className="relative block aspect-video w-full bg-black"
                      onClick={() => online && setZoomId(c.id)}
                      disabled={!online}
                    >
                      {online && frame ? (
                        <img
                          src={frame.dataUrl}
                          alt={`${c.name} screen`}
                          className="h-full w-full object-cover"
                        />
                      ) : (
                        <div className="flex h-full w-full items-center justify-center">
                          {online ? (
                            <Spinner className="h-5 w-5" />
                          ) : (
                            <MonitorOff size={26} className="text-line" />
                          )}
                        </div>
                      )}
                      <span
                        className={cn(
                          'absolute left-2 top-2 h-2.5 w-2.5 rounded-full',
                          c.status === 'IN_SESSION' && 'bg-good animate-pulse-soft',
                          c.status === 'LOCKED' && 'bg-accent',
                          c.status === 'MAINTENANCE' && 'bg-warning',
                          c.status === 'OFFLINE' && 'bg-critical'
                        )}
                      />
                    </button>
                    <div className="flex items-center justify-between gap-2 px-3 py-2">
                      <div className="min-w-0">
                        <p className="truncate text-sm font-semibold text-ink">{c.name}</p>
                        <p className="text-[10px] uppercase tracking-wider text-muted">{c.zone}</p>
                      </div>
                      <StatusChip status={c.status} />
                    </div>
                    <div className="flex flex-wrap gap-1 border-t border-line px-2 py-2">
                      <IconBtn title="Message" onClick={() => setMsgTarget(c)} disabled={!online}>
                        <MessageSquare size={13} />
                      </IconBtn>
                      <IconBtn title="Mute" onClick={() => void sendCommand(c.id, 'MUTE')} disabled={!online}>
                        <VolumeX size={13} />
                      </IconBtn>
                      <IconBtn title="Unmute" onClick={() => void sendCommand(c.id, 'UNMUTE')} disabled={!online}>
                        <Volume2 size={13} />
                      </IconBtn>
                      {isAdmin && (
                        <>
                          <IconBtn
                            title="Freeze input"
                            onClick={() => void sendCommand(c.id, 'FREEZE_INPUT')}
                            disabled={!online}
                          >
                            <Snowflake size={13} />
                          </IconBtn>
                          <IconBtn
                            title="Unfreeze input"
                            onClick={() => void sendCommand(c.id, 'UNFREEZE_INPUT')}
                            disabled={!online}
                          >
                            <Sun size={13} />
                          </IconBtn>
                          <IconBtn
                            title="Restart"
                            onClick={() => void sendCommand(c.id, 'RESTART')}
                            disabled={!online}
                            danger
                          >
                            <RotateCcw size={13} />
                          </IconBtn>
                          <IconBtn
                            title="Shut down"
                            onClick={() => void sendCommand(c.id, 'SHUTDOWN')}
                            disabled={!online}
                            danger
                          >
                            <Power size={13} />
                          </IconBtn>
                        </>
                      )}
                    </div>
                  </Card>
                </motion.div>
              );
            })}
          </AnimatePresence>
        </div>
      )}

      {/* zoom modal */}
      <Modal open={!!zoomId} onClose={() => setZoomId(null)} title={zoomComputer?.name ?? 'Screen'} wide>
        {zoomFrame ? (
          <div>
            <img src={zoomFrame.dataUrl} alt="Full screen" className="w-full rounded-xl border border-line" />
            <p className="mt-2 text-center text-xs text-muted">
              Captured {new Date(zoomFrame.capturedAt).toLocaleTimeString()} · refreshes while Live is on
            </p>
          </div>
        ) : (
          <div className="flex h-48 items-center justify-center">
            <Spinner />
          </div>
        )}
      </Modal>

      {/* per-PC message modal */}
      <Modal
        open={!!msgTarget}
        onClose={() => {
          setMsgTarget(null);
          setMsgText('');
        }}
        title={`Message ${msgTarget?.name ?? ''}`}
        footer={
          <>
            <Button variant="ghost" onClick={() => { setMsgTarget(null); setMsgText(''); }}>
              Cancel
            </Button>
            <Button
              icon={Send}
              disabled={!msgText.trim()}
              onClick={() => {
                if (msgTarget) void sendCommand(msgTarget.id, 'MESSAGE', msgText.trim());
                setMsgTarget(null);
                setMsgText('');
              }}
            >
              Send
            </Button>
          </>
        }
      >
        <Field label="Message shown on the customer's screen">
          <Input
            autoFocus
            value={msgText}
            maxLength={300}
            onChange={(e) => setMsgText(e.target.value)}
            placeholder="e.g. Please see the counter"
          />
        </Field>
      </Modal>

      {/* broadcast message modal */}
      <Modal
        open={broadcastMsg !== null}
        onClose={() => setBroadcastMsg(null)}
        title="Message all stations"
        footer={
          <>
            <Button variant="ghost" onClick={() => setBroadcastMsg(null)}>
              Cancel
            </Button>
            <Button
              icon={Send}
              disabled={!broadcastMsg?.trim()}
              onClick={() => {
                if (broadcastMsg?.trim()) void broadcast('MESSAGE', broadcastMsg.trim());
                setBroadcastMsg(null);
              }}
            >
              Send to all
            </Button>
          </>
        }
      >
        <Field label="Broadcast message">
          <Input
            autoFocus
            value={broadcastMsg ?? ''}
            maxLength={300}
            onChange={(e) => setBroadcastMsg(e.target.value)}
            placeholder="e.g. Closing in 15 minutes"
          />
        </Field>
      </Modal>
    </div>
  );
}

function StatusChip({ status }: { status: ComputerDTO['status'] }) {
  if (status === 'IN_SESSION') return <Badge tone="good">In session</Badge>;
  if (status === 'LOCKED') return <Badge tone="accent">Ready</Badge>;
  if (status === 'MAINTENANCE') return <Badge tone="warning">Maintenance</Badge>;
  return <Badge tone="critical">Offline</Badge>;
}

function IconBtn({
  children,
  title,
  onClick,
  disabled,
  danger,
}: {
  children: React.ReactNode;
  title: string;
  onClick: () => void;
  disabled?: boolean;
  danger?: boolean;
}) {
  return (
    <button
      title={title}
      onClick={onClick}
      disabled={disabled}
      className={cn(
        'flex h-7 w-7 items-center justify-center rounded-lg border border-line text-ink-2 transition-colors disabled:opacity-30',
        danger ? 'hover:border-critical/40 hover:text-[#ff8f8f]' : 'hover:border-accent/40 hover:text-accent'
      )}
    >
      {children}
    </button>
  );
}
