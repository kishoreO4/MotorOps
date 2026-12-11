import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  Bell,
  Building2,
  Cloud,
  Database,
  Download,
  Droplets,
  Edit3,
  KeyRound,
  RefreshCw,
  Save,
  Search,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { useApp } from '../../app/AppContext';
import { Badge } from '../ui/Badge';
import { Button } from '../ui/Button';

interface DbUserRow {
  id: string;
  username: string;
  operatorId: string;
  phoneNumber: string;
  userTier: 'Admin' | 'User';
  role: string;
  facilityAccess: string;
  assignedSystemId: string | null;
  assignedHouseId: string | null;
  passwordScheme: string;
  createdAt: string;
  lastLoginAt: string;
}

interface DbBlockRow {
  id: string;
  blockCode: string;
  name: string;
  location: string;
  ownerUserId: string | null;
  operatingMode: string;
  pumpState: string;
  tankLevelPct: number;
  housesCount: number;
  pairedPairingCode: string | null;
  pairedDeviceId: string | null;
  eepromVersion: number;
  lastUpdated: string;
}

interface DbSnapshot {
  summary: {
    schemaVersion: number;
    storageEngine: string;
    usersCount: number;
    systemsCount: number;
    housesCount: number;
    devicesCount: number;
    activeAlarmsCount: number;
    totalAlarmsCount: number;
    valveLogsCount: number;
    activitiesCount: number;
    otaReleasesCount: number;
    otaJobsCount: number;
    supabaseConfigured: boolean;
    vcsSync?: {
      enabled?: boolean;
      authenticated?: boolean;
      endpoint?: string;
      lastSyncedAt?: string | null;
      lastError?: string | null;
      snapshotRecordId?: string | null;
    } | null;
  };
  users: DbUserRow[];
  blocks: DbBlockRow[];
  alarms: Array<{ id: string; severity: string; status: string; equipmentName: string; description: string; timestamp: string }>;
  valveLogs: Array<{ id: string; valveLabel: string; blockName: string; action: string; actor: string; timestamp: string }>;
  activities: Array<{ id: string; actor: string; action: string; target: string; category: string; timestamp: string }>;
}

function formatIsoShort(iso?: string | null): string {
  if (!iso) return '—';
  const parsed = Date.parse(iso);
  return Number.isNaN(parsed) ? iso : new Date(parsed).toLocaleString();
}

export const AdminDatabasePanel: React.FC = () => {
  const { modFetch, currentUser, pushToast } = useApp();
  const [db, setDb] = useState<DbSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [subView, setSubView] = useState<'users' | 'blocks' | 'logs'>('users');
  const [userSearch, setUserSearch] = useState('');

  // Inline user edit state
  const [editingUserId, setEditingUserId] = useState<string | null>(null);
  const [userDraft, setUserDraft] = useState({
    username: '',
    operatorId: '',
    phoneNumber: '',
    newPassword: '',
  });

  // Inline block edit state
  const [editingBlockId, setEditingBlockId] = useState<string | null>(null);
  const [blockDraft, setBlockDraft] = useState({
    blockCode: '',
    name: '',
    location: '',
  });

  const loadDb = useCallback(async () => {
    setLoading(true);
    try {
      const snap = await modFetch<DbSnapshot>('/api/mod/database');
      setDb(snap);
    } catch (err) {
      pushToast({
        title: 'Database Read Failed',
        description: err instanceof Error ? err.message : 'Unable to fetch database tables.',
        variant: 'error',
      });
    } finally {
      setLoading(false);
    }
  }, [modFetch, pushToast]);

  useEffect(() => {
    let active = true;
    void modFetch<DbSnapshot>('/api/mod/database')
      .then((snap) => {
        if (active) {
          setDb(snap);
          setLoading(false);
        }
      })
      .catch((err) => {
        if (active) {
          setLoading(false);
          pushToast({
            title: 'Database Read Failed',
            description: err instanceof Error ? err.message : 'Unable to fetch database tables.',
            variant: 'error',
          });
        }
      });
    return () => {
      active = false;
    };
  }, [modFetch, pushToast]);

  const handleSaveUser = async (userId: string) => {
    setBusyKey(`user:${userId}`);
    try {
      await modFetch(`/api/mod/database/users/${encodeURIComponent(userId)}`, {
        method: 'PUT',
        body: JSON.stringify({
          username: userDraft.username,
          operatorId: userDraft.operatorId,
          phoneNumber: userDraft.phoneNumber,
          newPassword: userDraft.newPassword || undefined,
        }),
      });
      pushToast({
        title: 'Account Updated',
        description: userDraft.newPassword
          ? `Saved details & updated password for "${userDraft.username}".`
          : `Saved account "${userDraft.username}".`,
        variant: 'success',
      });
      setEditingUserId(null);
      await loadDb();
    } catch (err) {
      pushToast({
        title: 'Account Update Failed',
        description: err instanceof Error ? err.message : 'Could not update account.',
        variant: 'error',
      });
    } finally {
      setBusyKey(null);
    }
  };

  const handleDeleteUser = async (user: DbUserRow) => {
    setBusyKey(`del-user:${user.id}`);
    try {
      await modFetch(`/api/mod/database/users/${encodeURIComponent(user.id)}`, {
        method: 'DELETE',
      });
      pushToast({
        title: 'Account Removed',
        description: `Deleted "${user.username}" from database.`,
        variant: 'info',
      });
      await loadDb();
    } catch (err) {
      pushToast({
        title: 'Delete Failed',
        description: err instanceof Error ? err.message : 'Could not delete account.',
        variant: 'error',
      });
    } finally {
      setBusyKey(null);
    }
  };

  const handleSaveBlock = async (blockId: string) => {
    setBusyKey(`blk:${blockId}`);
    try {
      await modFetch(`/api/mod/database/blocks/${encodeURIComponent(blockId)}`, {
        method: 'PUT',
        body: JSON.stringify(blockDraft),
      });
      pushToast({
        title: 'Block Updated',
        description: `Saved ${blockDraft.blockCode} (${blockDraft.name}).`,
        variant: 'success',
      });
      setEditingBlockId(null);
      await loadDb();
    } catch (err) {
      pushToast({
        title: 'Block Update Failed',
        description: err instanceof Error ? err.message : 'Could not update block.',
        variant: 'error',
      });
    } finally {
      setBusyKey(null);
    }
  };

  const handleDeleteBlock = async (block: DbBlockRow) => {
    setBusyKey(`del-blk:${block.id}`);
    try {
      await modFetch(`/api/mod/database/blocks/${encodeURIComponent(block.id)}`, {
        method: 'DELETE',
      });
      pushToast({
        title: 'Block Deleted',
        description: `Removed ${block.blockCode} from database.`,
        variant: 'info',
      });
      await loadDb();
    } catch (err) {
      pushToast({
        title: 'Delete Block Failed',
        description: err instanceof Error ? err.message : 'Could not delete block.',
        variant: 'error',
      });
    } finally {
      setBusyKey(null);
    }
  };

  const handleMaintenance = async (
    action: 'clearValveLogs' | 'resolveAllAlarms' | 'clearActivities' | 'syncVcsNow'
  ) => {
    setBusyKey(`maint:${action}`);
    try {
      const res = await modFetch<{ ok: boolean; message: string }>('/api/mod/database/maintenance', {
        method: 'POST',
        body: JSON.stringify({ action }),
      });
      pushToast({
        title: 'Database Maintenance',
        description: res.message,
        variant: 'success',
      });
      await loadDb();
    } catch (err) {
      pushToast({
        title: 'Maintenance Failed',
        description: err instanceof Error ? err.message : 'Maintenance action failed.',
        variant: 'error',
      });
    } finally {
      setBusyKey(null);
    }
  };

  const handleDownloadJson = () => {
    if (!db) return;
    const blob = new Blob([JSON.stringify(db, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `motorops-db-snapshot-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  if (loading && !db) {
    return (
      <div className="rounded-lg border border-[#D4E2CF] bg-white p-6 text-center text-xs text-[#66756F]">
        Loading MotorOps database tables…
      </div>
    );
  }

  const s = db?.summary;

  return (
    <div className="space-y-3.5">
      {/* Database Engine & Overview Cards */}
      <section className="rounded-lg border border-[#D4E2CF] bg-white p-4 space-y-3.5">
        <div className="gsv-section-head -mx-4 -mt-4 flex flex-wrap items-center justify-between gap-2 rounded-t-[7px] px-4 py-3">
          <div className="flex items-center gap-2">
            <Database className="h-4 w-4 text-[#2D6E15]" />
            <h2 className="gsv-heading">Database &amp; Cloud Storage Inspector</h2>
            {s && <Badge tone="green">Schema v{s.schemaVersion}</Badge>}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              size="sm"
              variant="secondary"
              disabled={loading}
              onClick={() => void loadDb()}
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
              Refresh
            </Button>
            <Button
              size="sm"
              variant="secondary"
              disabled={busyKey === 'maint:syncVcsNow'}
              onClick={() => void handleMaintenance('syncVcsNow')}
            >
              <Cloud className="h-3.5 w-3.5 text-[#3C7B1F]" />
              {busyKey === 'maint:syncVcsNow' ? 'Syncing…' : 'Sync VCS Now'}
            </Button>
            <Button size="sm" variant="primary" disabled={!db} onClick={handleDownloadJson}>
              <Download className="h-3.5 w-3.5" />
              Export JSON
            </Button>
          </div>
        </div>

        {s && (
          <>
            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-6">
              <div className="rounded-md border border-[#DCE5DA] bg-[#FAFBF9] p-2.5">
                <p className="text-[10px] font-semibold uppercase text-[#66756F]">Accounts</p>
                <p className="mt-0.5 font-mono text-lg font-bold text-[#1E2B30]">{s.usersCount}</p>
              </div>
              <div className="rounded-md border border-[#DCE5DA] bg-[#FAFBF9] p-2.5">
                <p className="text-[10px] font-semibold uppercase text-[#66756F]">Blocks / Houses</p>
                <p className="mt-0.5 font-mono text-lg font-bold text-[#1E2B30]">
                  {s.systemsCount} / {s.housesCount}
                </p>
              </div>
              <div className="rounded-md border border-[#DCE5DA] bg-[#FAFBF9] p-2.5">
                <p className="text-[10px] font-semibold uppercase text-[#66756F]">ESP Devices</p>
                <p className="mt-0.5 font-mono text-lg font-bold text-[#1E2B30]">{s.devicesCount}</p>
              </div>
              <div className="rounded-md border border-[#DCE5DA] bg-[#FAFBF9] p-2.5">
                <p className="text-[10px] font-semibold uppercase text-[#66756F]">Active / Alarms</p>
                <p className="mt-0.5 font-mono text-lg font-bold text-[#1E2B30]">
                  {s.activeAlarmsCount} / {s.totalAlarmsCount}
                </p>
              </div>
              <div className="rounded-md border border-[#DCE5DA] bg-[#FAFBF9] p-2.5">
                <p className="text-[10px] font-semibold uppercase text-[#66756F]">Valve / Act Logs</p>
                <p className="mt-0.5 font-mono text-lg font-bold text-[#1E2B30]">
                  {s.valveLogsCount} / {s.activitiesCount}
                </p>
              </div>
              <div className="rounded-md border border-[#DCE5DA] bg-[#FAFBF9] p-2.5">
                <p className="text-[10px] font-semibold uppercase text-[#66756F]">OTA Rel / Jobs</p>
                <p className="mt-0.5 font-mono text-lg font-bold text-[#1E2B30]">
                  {s.otaReleasesCount} / {s.otaJobsCount}
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-[#E3ECE0] bg-[#F7FAF5] px-3 py-2 text-[11px] text-[#4E6155]">
              <span>
                Engine: <strong className="text-[#1E2B30]">{s.storageEngine}</strong>
                {s.vcsSync?.lastSyncedAt ? ` · Last Cloud Sync: ${formatIsoShort(s.vcsSync.lastSyncedAt)}` : ''}
              </span>
              <div className="flex items-center gap-2">
                <Badge tone={s.vcsSync?.authenticated ? 'green' : 'neutral'}>
                  VCS Sync: {s.vcsSync?.authenticated ? 'Connected' : 'Local Only'}
                </Badge>
                <Badge tone={s.supabaseConfigured ? 'green' : 'neutral'}>
                  Supabase: {s.supabaseConfigured ? 'Enabled' : 'JSON Local'}
                </Badge>
              </div>
            </div>
          </>
        )}

        {/* Sub-table switcher */}
        <div className="flex flex-wrap gap-1.5 border-b border-[#E5EDE2] pb-2.5">
          {(
            [
              { id: 'users', label: `Accounts & Passwords (${db?.users.length ?? 0})`, icon: Users },
              { id: 'blocks', label: `Blocks & Tanks (${db?.blocks.length ?? 0})`, icon: Building2 },
              { id: 'logs', label: 'Alarms, Valves & Logs', icon: Activity },
            ] as const
          ).map((t) => {
            const Icon = t.icon;
            const active = subView === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setSubView(t.id)}
                className={`inline-flex cursor-pointer items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition-colors ${
                  active
                    ? 'bg-[#4E9B2A] text-white'
                    : 'border border-[#DCE5DA] bg-[#FAFBF9] text-[#55625C] hover:bg-white'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                {t.label}
              </button>
            );
          })}
        </div>

        {/* Tab 1: Registered Accounts & Credentials */}
        {subView === 'users' && (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-[11px] text-[#66756F]">
                Passwords are stored encrypted (<span className="font-mono">scrypt</span> / <span className="font-mono">pbkdf2</span>). Inspect accounts, update user IDs or mobile numbers, set new passwords, or remove unused accounts.
              </p>
              <div className="relative w-full sm:w-64">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#74817B]" />
                <input
                  type="text"
                  value={userSearch}
                  onChange={(e) => setUserSearch(e.target.value)}
                  placeholder="Filter by User ID, name, mobile…"
                  className="h-8 w-full rounded-md border border-[#D4E2CE] bg-white pl-8 pr-2.5 text-xs text-[#1E2B30] placeholder:text-[#86948E] focus:border-[#4E9B2A] focus:outline-none"
                />
              </div>
            </div>
            <div className="space-y-2">
              {(db?.users ?? [])
                .filter((u) => {
                  const q = userSearch.trim().toLowerCase();
                  if (!q) return true;
                  return (
                    u.username.toLowerCase().includes(q) ||
                    u.operatorId.toLowerCase().includes(q) ||
                    (u.phoneNumber || '').toLowerCase().includes(q)
                  );
                })
                .map((u) => {
                const isEditing = editingUserId === u.id;
                const isSelf = currentUser?.id === u.id;
                return (
                  <div
                    key={u.id}
                    className="rounded-lg border border-[#DCE5DA] bg-[#FAFBF9] p-3 text-xs"
                  >
                    {!isEditing ? (
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="space-y-0.5 min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-mono font-bold text-[#1E2B30]">{u.username}</span>
                            <span className="font-semibold text-[#3C4B44]">{u.operatorId}</span>
                            <Badge tone="neutral">{u.passwordScheme}</Badge>
                            {isSelf && <Badge tone="green">Current Session</Badge>}
                          </div>
                          <p className="font-mono text-[11px] text-[#66756F]">
                            ID: {u.id} · Mobile: {u.phoneNumber || '—'} · Last Login: {formatIsoShort(u.lastLoginAt)}
                          </p>
                        </div>
                        <div className="flex items-center gap-1.5">
                          <Button
                            size="sm"
                            variant="secondary"
                            onClick={() => {
                              setEditingUserId(u.id);
                              setUserDraft({
                                username: u.username,
                                operatorId: u.operatorId,
                                phoneNumber: u.phoneNumber,
                                newPassword: '',
                              });
                            }}
                          >
                            <Edit3 className="h-3.5 w-3.5 text-[#3C7B1F]" />
                            Edit / Password
                          </Button>
                          {!isSelf && (
                            <Button
                              size="sm"
                              variant="ghost"
                              disabled={busyKey === `del-user:${u.id}`}
                              onClick={() => void handleDeleteUser(u)}
                              className="text-[#C82820] hover:bg-[#FDECEA]"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </Button>
                          )}
                        </div>
                      </div>
                    ) : (
                      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
                        <div>
                          <label className="block text-[10.5px] font-medium text-[#55625C]">Username</label>
                          <input
                            type="text"
                            value={userDraft.username}
                            onChange={(e) => setUserDraft((p) => ({ ...p, username: e.target.value }))}
                            className="mt-1 h-8 w-full rounded border border-[#D4E2CE] bg-white px-2.5 text-xs"
                          />
                        </div>
                        <div>
                          <label className="block text-[10.5px] font-medium text-[#55625C]">Display Name</label>
                          <input
                            type="text"
                            value={userDraft.operatorId}
                            onChange={(e) => setUserDraft((p) => ({ ...p, operatorId: e.target.value }))}
                            className="mt-1 h-8 w-full rounded border border-[#D4E2CE] bg-white px-2.5 text-xs"
                          />
                        </div>
                        <div>
                          <label className="block text-[10.5px] font-medium text-[#55625C]">Mobile Number</label>
                          <input
                            type="tel"
                            value={userDraft.phoneNumber}
                            onChange={(e) => setUserDraft((p) => ({ ...p, phoneNumber: e.target.value }))}
                            placeholder="+91..."
                            className="mt-1 h-8 w-full rounded border border-[#D4E2CE] bg-white px-2.5 font-mono text-xs"
                          />
                        </div>
                        <div>
                          <label className="block text-[10.5px] font-medium text-[#55625C]">
                            <KeyRound className="mr-1 inline h-3 w-3 text-[#D1602D]" />
                            New Password (Optional)
                          </label>
                          <input
                            type="text"
                            value={userDraft.newPassword}
                            onChange={(e) => setUserDraft((p) => ({ ...p, newPassword: e.target.value }))}
                            placeholder="Leave blank to keep"
                            className="mt-1 h-8 w-full rounded border border-[#D4E2CE] bg-white px-2.5 font-mono text-xs"
                          />
                        </div>
                        <div className="flex items-center justify-end gap-2 sm:col-span-2 lg:col-span-4">
                          <Button size="sm" variant="ghost" onClick={() => setEditingUserId(null)}>
                            <X className="h-3.5 w-3.5" />
                            Cancel
                          </Button>
                          <Button
                            size="sm"
                            variant="primary"
                            disabled={busyKey === `user:${u.id}`}
                            onClick={() => void handleSaveUser(u.id)}
                          >
                            <Save className="h-3.5 w-3.5" />
                            Save Account
                          </Button>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* Tab 2: Blocks & Tanks */}
        {subView === 'blocks' && (
          <div className="space-y-2">
            {(db?.blocks ?? []).length === 0 ? (
              <p className="rounded border border-dashed border-[#DCE5DA] p-4 text-center text-xs text-[#74817B]">
                No blocks saved in the database.
              </p>
            ) : (
              (db?.blocks ?? []).map((b) => {
                const isEditing = editingBlockId === b.id;
                return (
                  <div key={b.id} className="rounded-lg border border-[#DCE5DA] bg-[#FAFBF9] p-3 text-xs">
                    {!isEditing ? (
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="space-y-0.5">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-mono font-bold text-[#1E2B30]">{b.blockCode}</span>
                            <span className="font-semibold text-[#26343A]">{b.name}</span>
                            <Badge tone={b.pumpState === 'RUNNING' ? 'green' : 'neutral'}>{b.pumpState}</Badge>
                            <Badge tone="neutral">{b.tankLevelPct}% Tank</Badge>
                          </div>
                          <p className="font-mono text-[11px] text-[#66756F]">
                            ID: {b.id} · Loc: {b.location} · Owner: {b.ownerUserId || 'Global'} · Houses: {b.housesCount} · ESP: {b.pairedPairingCode || 'Unlinked'} · EEPROM v{b.eepromVersion}
                          </p>
                        </div>
                        <div className="flex items-center gap-1.5">
                          <Button
                            size="sm"
                            variant="secondary"
                            onClick={() => {
                              setEditingBlockId(b.id);
                              setBlockDraft({ blockCode: b.blockCode, name: b.name, location: b.location });
                            }}
                          >
                            <Edit3 className="h-3.5 w-3.5 text-[#3C7B1F]" />
                            Edit
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            disabled={busyKey === `del-blk:${b.id}`}
                            onClick={() => void handleDeleteBlock(b)}
                            className="text-[#C82820] hover:bg-[#FDECEA]"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </Button>
                        </div>
                      </div>
                    ) : (
                      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                        <div>
                          <label className="block text-[10.5px] font-medium text-[#55625C]">Block Code</label>
                          <input
                            type="text"
                            value={blockDraft.blockCode}
                            onChange={(e) => setBlockDraft((p) => ({ ...p, blockCode: e.target.value }))}
                            className="mt-1 h-8 w-full rounded border border-[#D4E2CE] bg-white px-2.5 font-mono text-xs"
                          />
                        </div>
                        <div>
                          <label className="block text-[10.5px] font-medium text-[#55625C]">Block Name</label>
                          <input
                            type="text"
                            value={blockDraft.name}
                            onChange={(e) => setBlockDraft((p) => ({ ...p, name: e.target.value }))}
                            className="mt-1 h-8 w-full rounded border border-[#D4E2CE] bg-white px-2.5 text-xs"
                          />
                        </div>
                        <div>
                          <label className="block text-[10.5px] font-medium text-[#55625C]">Location</label>
                          <input
                            type="text"
                            value={blockDraft.location}
                            onChange={(e) => setBlockDraft((p) => ({ ...p, location: e.target.value }))}
                            className="mt-1 h-8 w-full rounded border border-[#D4E2CE] bg-white px-2.5 text-xs"
                          />
                        </div>
                        <div className="flex items-center justify-end gap-2 sm:col-span-3">
                          <Button size="sm" variant="ghost" onClick={() => setEditingBlockId(null)}>
                            Cancel
                          </Button>
                          <Button
                            size="sm"
                            variant="primary"
                            disabled={busyKey === `blk:${b.id}`}
                            onClick={() => void handleSaveBlock(b.id)}
                          >
                            <Save className="h-3.5 w-3.5" />
                            Save Block
                          </Button>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>
        )}

        {/* Tab 3: Logs & Maintenance */}
        {subView === 'logs' && (
          <div className="space-y-3">
            <div className="flex flex-wrap gap-2">
              <Button
                size="sm"
                variant="secondary"
                disabled={busyKey === 'maint:resolveAllAlarms'}
                onClick={() => void handleMaintenance('resolveAllAlarms')}
              >
                <Bell className="h-3.5 w-3.5 text-[#3C7B1F]" />
                Resolve All Active Alerts
              </Button>
              <Button
                size="sm"
                variant="secondary"
                disabled={busyKey === 'maint:clearValveLogs'}
                onClick={() => void handleMaintenance('clearValveLogs')}
              >
                <Droplets className="h-3.5 w-3.5 text-[#D1602D]" />
                Clear Valve Event Logs
              </Button>
              <Button
                size="sm"
                variant="ghost"
                disabled={busyKey === 'maint:clearActivities'}
                onClick={() => void handleMaintenance('clearActivities')}
                className="text-[#C82820] hover:bg-[#FDECEA]"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Clear Activity Logs
              </Button>
            </div>

            <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
              <div className="rounded-md border border-[#DCE5DA] bg-[#FAFBF9] p-3">
                <p className="mb-2 text-[11px] font-bold uppercase text-[#55625C]">
                  Recent Alerts ({db?.alarms.length ?? 0})
                </p>
                <div className="max-h-56 space-y-1.5 overflow-y-auto text-[11px]">
                  {(db?.alarms ?? []).map((a) => (
                    <div key={a.id} className="rounded border border-[#E5EDE2] bg-white px-2.5 py-1.5">
                      <div className="flex justify-between gap-2 font-semibold text-[#1E2B30]">
                        <span>{a.equipmentName}</span>
                        <span className="font-mono text-[10px] text-[#74817B]">{a.status}</span>
                      </div>
                      <p className="text-[#55625C]">{a.description}</p>
                    </div>
                  ))}
                  {(db?.alarms.length ?? 0) === 0 && <p className="text-[#74817B]">No alarms logged.</p>}
                </div>
              </div>

              <div className="rounded-md border border-[#DCE5DA] bg-[#FAFBF9] p-3">
                <p className="mb-2 text-[11px] font-bold uppercase text-[#55625C]">
                  Recent Audit Activity ({db?.activities.length ?? 0})
                </p>
                <div className="max-h-56 space-y-1.5 overflow-y-auto text-[11px]">
                  {(db?.activities ?? []).map((act) => (
                    <div key={act.id} className="rounded border border-[#E5EDE2] bg-white px-2.5 py-1.5">
                      <div className="flex justify-between gap-2 font-semibold text-[#1E2B30]">
                        <span>{act.action}</span>
                        <span className="font-mono text-[10px] text-[#74817B]">{act.timestamp}</span>
                      </div>
                      <p className="text-[#55625C]">
                        {act.actor} · {act.target}
                      </p>
                    </div>
                  ))}
                  {(db?.activities.length ?? 0) === 0 && <p className="text-[#74817B]">No activities logged.</p>}
                </div>
              </div>
            </div>
          </div>
        )}
      </section>
    </div>
  );
};
