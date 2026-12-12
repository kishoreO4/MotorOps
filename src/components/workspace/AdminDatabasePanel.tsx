import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  Bell,
  Building2,
  ChevronLeft,
  ChevronRight,
  Cloud,
  Code2,
  Cpu,
  Database,
  Download,
  Droplets,
  Edit3,
  KeyRound,
  RefreshCw,
  Save,
  Search,
  Table2,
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

interface DbDeviceRow {
  deviceId: string;
  pairingCode: string;
  deviceName?: string;
  boardType?: string;
  firmwareVersion?: string;
  connectionMode?: string;
  ipAddress?: string;
  macAddress?: string;
  wifiSsid?: string;
  pairedSystemId?: string;
  otaStatus?: string;
  lastSeenAt?: string;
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
  devices?: DbDeviceRow[];
  alarms: Array<{ id: string; severity: string; status: string; equipmentName: string; description: string; timestamp: string }>;
  valveLogs: Array<{ id: string; valveLabel: string; blockName: string; action: string; actor: string; timestamp: string }>;
  activities: Array<{ id: string; actor: string; action: string; target: string; category: string; timestamp: string }>;
  pagination?: {
    table: DbTableKey;
    page: number;
    pageSize: number;
    totalRows: number;
    totalPages: number;
    query: string;
  };
}

type DbTableKey = 'users' | 'scada_systems' | 'esp_devices' | 'alarms' | 'valve_logs' | 'activities';

function formatIsoShort(iso?: string | null): string {
  if (!iso) return '';
  const parsed = Date.parse(iso);
  return Number.isNaN(parsed) ? iso : new Date(parsed).toLocaleString();
}

const NullCell: React.FC = () => (
  <span className="italic text-[#9AA7A1]">NULL</span>
);

export const AdminDatabasePanel: React.FC = () => {
  const { modFetch, currentUser, pushToast } = useApp();
  const [db, setDb] = useState<DbSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [activeTable, setActiveTable] = useState<DbTableKey>('users');
  const [viewMode, setViewMode] = useState<'table' | 'json'>('table');
  const [rowFilter, setRowFilter] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(50);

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

  useEffect(() => {
    const t = setTimeout(() => {
      setDebouncedQuery(rowFilter);
      setPage(1);
    }, 200);
    return () => clearTimeout(t);
  }, [rowFilter]);

  const loadDb = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams({
        table: activeTable,
        page: String(page),
        pageSize: String(pageSize),
      });
      if (debouncedQuery.trim()) qs.set('q', debouncedQuery.trim());
      const snap = await modFetch<DbSnapshot>(`/api/mod/database?${qs.toString()}`);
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
  }, [modFetch, pushToast, activeTable, page, pageSize, debouncedQuery]);

  useEffect(() => {
    let active = true;
    const qs = new URLSearchParams({
      table: activeTable,
      page: String(page),
      pageSize: String(pageSize),
    });
    if (debouncedQuery.trim()) qs.set('q', debouncedQuery.trim());
    void modFetch<DbSnapshot>(`/api/mod/database?${qs.toString()}`)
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
  }, [modFetch, pushToast, activeTable, page, pageSize, debouncedQuery]);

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
        title: 'Row Updated (users)',
        description: userDraft.newPassword
          ? `Saved details & updated password hash for "${userDraft.username}".`
          : `Saved account "${userDraft.username}".`,
        variant: 'success',
      });
      setEditingUserId(null);
      await loadDb();
    } catch (err) {
      pushToast({
        title: 'Row Update Failed',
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
        title: 'Row Deleted (users)',
        description: `Removed "${user.username}" (${user.id}).`,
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
        title: 'Row Updated (scada_systems)',
        description: `Saved ${blockDraft.blockCode} (${blockDraft.name}).`,
        variant: 'success',
      });
      setEditingBlockId(null);
      await loadDb();
    } catch (err) {
      pushToast({
        title: 'Row Update Failed',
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
        title: 'Row Deleted (scada_systems)',
        description: `Removed ${block.blockCode} (${block.id}).`,
        variant: 'info',
      });
      await loadDb();
    } catch (err) {
      pushToast({
        title: 'Delete Failed',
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

  const handleDownloadJson = async () => {
    if (!db) return;
    let payload: DbSnapshot = db;
    try {
      payload = await modFetch<DbSnapshot>('/api/mod/database?exportAll=1');
    } catch {
      payload = db;
    }
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `motorops-db-snapshot-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const tableRows = useMemo(() => {
    return {
      users: db?.users ?? [],
      scada_systems: db?.blocks ?? [],
      esp_devices: db?.devices ?? [],
      alarms: db?.alarms ?? [],
      valve_logs: db?.valveLogs ?? [],
      activities: db?.activities ?? [],
    };
  }, [db]);

  if (loading && !db) {
    return (
      <div className="rounded-lg border border-[#D4E2CF] bg-white p-6 text-center text-xs text-[#66756F]">
        Connecting to MotorOps Database Explorer…
      </div>
    );
  }

  const s = db?.summary;
  const tablesMeta: Array<{
    id: DbTableKey;
    sqlName: string;
    pk: string;
    count: number;
    icon: React.ComponentType<{ className?: string }>;
  }> = [
    { id: 'users', sqlName: 'users', pk: 'id', count: s?.usersCount ?? db?.users.length ?? 0, icon: Users },
    { id: 'scada_systems', sqlName: 'scada_systems', pk: 'system_id', count: s?.systemsCount ?? db?.blocks.length ?? 0, icon: Building2 },
    { id: 'esp_devices', sqlName: 'esp_devices', pk: 'pairing_code', count: s?.devicesCount ?? db?.devices?.length ?? 0, icon: Cpu },
    { id: 'alarms', sqlName: 'alarms', pk: 'id', count: s?.totalAlarmsCount ?? db?.alarms.length ?? 0, icon: Bell },
    { id: 'valve_logs', sqlName: 'valve_logs', pk: 'id', count: s?.valveLogsCount ?? db?.valveLogs.length ?? 0, icon: Droplets },
    { id: 'activities', sqlName: 'activities', pk: 'id', count: s?.activitiesCount ?? db?.activities.length ?? 0, icon: Activity },
  ];

  const activeMeta = tablesMeta.find((t) => t.id === activeTable) ?? tablesMeta[0];
  const currentRows = tableRows[activeTable];
  const pg = db?.pagination;
  const activePage = pg?.table === activeTable ? pg.page : page;
  const activePageSize = pg?.table === activeTable ? pg.pageSize : pageSize;
  const totalMatchingRows = pg?.table === activeTable ? pg.totalRows : activeMeta.count;
  const totalPages = pg?.table === activeTable ? pg.totalPages : Math.max(1, Math.ceil(totalMatchingRows / activePageSize));
  const rowOffset = (activePage - 1) * activePageSize;

  return (
    <section className="overflow-hidden rounded-xl border border-[#84B971] bg-white shadow-[0_6px_18px_rgba(22,59,14,0.08)]">
      {/* Top Studio Header Bar */}
      <div className="gsv-admin-section-head flex flex-wrap items-center justify-between gap-2 px-5 py-3.5">
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-[#A3E635]/40 bg-white/15 text-[#BEF264] shadow-inner">
            <Database className="h-4.5 w-4.5" />
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="rounded bg-[#A3E635] px-1.5 py-0.5 font-mono text-[10px] font-extrabold text-[#122B0B]">
              02
            </span>
            <h2 className="gsv-admin-heading">Database Table Explorer</h2>
            {s && (
              <Badge tone="green">
                motorops_db · v{s.schemaVersion}
              </Badge>
            )}
            {s?.vcsSync?.authenticated && (
              <Badge tone="green">VCS Sync Active</Badge>
            )}
          </div>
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
          <Button
            size="sm"
            variant="primary"
            disabled={!db}
            onClick={() => void handleDownloadJson()}
            className="!border-[#BEF264] !bg-[#A3E635] !bg-none font-semibold !text-[#122B0B] hover:!bg-[#BEF264]"
          >
            <Download className="h-3.5 w-3.5" />
            Export Snapshot
          </Button>
        </div>
      </div>

      {/* Engine Status Strip */}
      {s && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E3ECE0] bg-[#F7FAF5] px-4 py-2 font-mono text-[11px] text-[#4E6155]">
          <span>
            Engine: <strong className="text-[#1E2B30]">{s.storageEngine}</strong> · Tables:{' '}
            <strong className="text-[#1E2B30]">6</strong> · Total Rows:{' '}
            <strong className="text-[#1E2B30]">
              {s.usersCount + s.systemsCount + s.devicesCount + s.totalAlarmsCount + s.valveLogsCount + s.activitiesCount}
            </strong>
          </span>
          <span>
            {s.vcsSync?.lastSyncedAt ? `Last Sync: ${formatIsoShort(s.vcsSync.lastSyncedAt)}` : 'Local Persistence'} ·{' '}
            {s.supabaseConfigured ? 'PostgreSQL / Supabase' : 'store.json'}
          </span>
        </div>
      )}

      {/* Split Database Studio Body: Schema Sidebar + Spreadsheet Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-[225px_minmax(0,1fr)]">
        {/* Left Schema Tree */}
        <aside className="border-b border-[#E3ECE0] bg-[#FAFBF9] p-3 lg:border-b-0 lg:border-r">
          <div className="mb-2 flex items-center justify-between px-1 text-[10px] font-bold uppercase tracking-wider text-[#66756F]">
            <span>public schema (6)</span>
            <span>rows</span>
          </div>
          <div className="flex flex-row flex-wrap gap-1 lg:flex-col">
            {tablesMeta.map((tbl) => {
              const Icon = tbl.icon;
              const selected = activeTable === tbl.id;
              return (
                <button
                  key={tbl.id}
                  type="button"
                  onClick={() => {
                    setActiveTable(tbl.id);
                    setPage(1);
                    setEditingUserId(null);
                    setEditingBlockId(null);
                  }}
                  className={`flex cursor-pointer items-center justify-between gap-2 rounded-md px-2.5 py-1.5 font-mono text-xs transition-colors ${
                    selected
                      ? 'bg-[#EAF4E4] font-bold text-[#2D6E15] ring-1 ring-[#B9D8A8]'
                      : 'text-[#3C4B44] hover:bg-white'
                  }`}
                >
                  <span className="flex items-center gap-1.5 truncate">
                    <Icon className="h-3.5 w-3.5 shrink-0" />
                    <span className="truncate">{tbl.sqlName}</span>
                  </span>
                  <span
                    className={`rounded px-1.5 py-0.5 text-[10px] ${
                      selected ? 'bg-[#4E9B2A] text-white' : 'bg-[#E8EEE6] text-[#55625C]'
                    }`}
                  >
                    {tbl.count}
                  </span>
                </button>
              );
            })}
          </div>
        </aside>

        {/* Right Table Toolbar + Grid */}
        <div className="min-w-0">
          {/* SQL Query / Toolbar Bar */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E3ECE0] bg-white px-4 py-2.5">
            <div className="flex flex-wrap items-center gap-2">
              <code className="rounded border border-[#DCE5DA] bg-[#F7FAF5] px-2 py-1 font-mono text-[11px] font-semibold text-[#1E2B30]">
                SELECT * FROM {activeMeta.sqlName}{debouncedQuery.trim() ? ' WHERE ...' : ''} LIMIT {activePageSize} OFFSET {rowOffset};
              </code>
              <span className="font-mono text-[10.5px] text-[#74817B]">
                PK: {activeMeta.pk} · {totalMatchingRows.toLocaleString()} rows
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="relative">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#74817B]" />
                <input
                  type="text"
                  value={rowFilter}
                  onChange={(e) => setRowFilter(e.target.value)}
                  placeholder="Filter rows…"
                  className="h-7 w-44 rounded border border-[#DCE3DD] bg-[#FAFBF9] pl-8 pr-2 font-mono text-[11px] text-[#1E2B30] focus:border-[#4E9B2A] focus:outline-none"
                />
              </div>

              <div className="inline-flex rounded border border-[#DCE3DD] bg-[#FAFBF9] p-0.5">
                <button
                  type="button"
                  onClick={() => setViewMode('table')}
                  className={`inline-flex cursor-pointer items-center gap-1 rounded px-2 py-0.5 text-[11px] font-semibold ${
                    viewMode === 'table' ? 'bg-white text-[#2D6E15] shadow-xs' : 'text-[#66756F]'
                  }`}
                >
                  <Table2 className="h-3 w-3" />
                  Grid
                </button>
                <button
                  type="button"
                  onClick={() => setViewMode('json')}
                  className={`inline-flex cursor-pointer items-center gap-1 rounded px-2 py-0.5 text-[11px] font-semibold ${
                    viewMode === 'json' ? 'bg-white text-[#2D6E15] shadow-xs' : 'text-[#66756F]'
                  }`}
                >
                  <Code2 className="h-3 w-3" />
                  JSON
                </button>
              </div>

              {activeTable === 'alarms' && (
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={busyKey === 'maint:resolveAllAlarms'}
                  onClick={() => void handleMaintenance('resolveAllAlarms')}
                >
                  Resolve All
                </Button>
              )}
              {activeTable === 'valve_logs' && (
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={busyKey === 'maint:clearValveLogs'}
                  onClick={() => void handleMaintenance('clearValveLogs')}
                >
                  Truncate Logs
                </Button>
              )}
              {activeTable === 'activities' && (
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={busyKey === 'maint:clearActivities'}
                  onClick={() => void handleMaintenance('clearActivities')}
                  className="text-[#C82820] hover:bg-[#FDECEA]"
                >
                  Truncate Activity
                </Button>
              )}
            </div>
          </div>

          {/* Inline Editor Drawer for users / scada_systems */}
          {activeTable === 'users' && editingUserId && (
            <div className="border-b border-[#DCE5DA] bg-[#F7FAF5] p-3 text-xs">
              <div className="mb-2 flex items-center justify-between">
                <span className="font-mono font-bold text-[#1E2B30]">
                  UPDATE users WHERE id = &apos;{editingUserId}&apos;
                </span>
                <button
                  type="button"
                  onClick={() => setEditingUserId(null)}
                  className="text-[#66756F] hover:text-[#1E2B30]"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
                <div>
                  <label className="block font-mono text-[10px] font-semibold text-[#55625C]">username</label>
                  <input
                    type="text"
                    value={userDraft.username}
                    onChange={(e) => setUserDraft((p) => ({ ...p, username: e.target.value }))}
                    className="mt-1 h-8 w-full rounded border border-[#D4E2CE] bg-white px-2.5 font-mono text-xs"
                  />
                </div>
                <div>
                  <label className="block font-mono text-[10px] font-semibold text-[#55625C]">operator_id</label>
                  <input
                    type="text"
                    value={userDraft.operatorId}
                    onChange={(e) => setUserDraft((p) => ({ ...p, operatorId: e.target.value }))}
                    className="mt-1 h-8 w-full rounded border border-[#D4E2CE] bg-white px-2.5 text-xs"
                  />
                </div>
                <div>
                  <label className="block font-mono text-[10px] font-semibold text-[#55625C]">phone_number</label>
                  <input
                    type="tel"
                    value={userDraft.phoneNumber}
                    onChange={(e) => setUserDraft((p) => ({ ...p, phoneNumber: e.target.value }))}
                    placeholder="+91..."
                    className="mt-1 h-8 w-full rounded border border-[#D4E2CE] bg-white px-2.5 font-mono text-xs"
                  />
                </div>
                <div>
                  <label className="block font-mono text-[10px] font-semibold text-[#55625C]">
                    <KeyRound className="mr-1 inline h-3 w-3 text-[#D1602D]" />
                    new password_hash
                  </label>
                  <input
                    type="text"
                    value={userDraft.newPassword}
                    onChange={(e) => setUserDraft((p) => ({ ...p, newPassword: e.target.value }))}
                    placeholder="Leave blank to keep"
                    className="mt-1 h-8 w-full rounded border border-[#D4E2CE] bg-white px-2.5 font-mono text-xs"
                  />
                </div>
              </div>
              <div className="mt-2.5 flex justify-end gap-2">
                <Button size="sm" variant="ghost" onClick={() => setEditingUserId(null)}>
                  Cancel
                </Button>
                <Button
                  size="sm"
                  variant="primary"
                  disabled={busyKey === `user:${editingUserId}`}
                  onClick={() => void handleSaveUser(editingUserId)}
                >
                  <Save className="h-3.5 w-3.5" />
                  Commit Row
                </Button>
              </div>
            </div>
          )}

          {activeTable === 'scada_systems' && editingBlockId && (
            <div className="border-b border-[#DCE5DA] bg-[#F7FAF5] p-3 text-xs">
              <div className="mb-2 flex items-center justify-between">
                <span className="font-mono font-bold text-[#1E2B30]">
                  UPDATE scada_systems WHERE system_id = &apos;{editingBlockId}&apos;
                </span>
                <button
                  type="button"
                  onClick={() => setEditingBlockId(null)}
                  className="text-[#66756F] hover:text-[#1E2B30]"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                <div>
                  <label className="block font-mono text-[10px] font-semibold text-[#55625C]">block_code</label>
                  <input
                    type="text"
                    value={blockDraft.blockCode}
                    onChange={(e) => setBlockDraft((p) => ({ ...p, blockCode: e.target.value }))}
                    className="mt-1 h-8 w-full rounded border border-[#D4E2CE] bg-white px-2.5 font-mono text-xs"
                  />
                </div>
                <div>
                  <label className="block font-mono text-[10px] font-semibold text-[#55625C]">system_name</label>
                  <input
                    type="text"
                    value={blockDraft.name}
                    onChange={(e) => setBlockDraft((p) => ({ ...p, name: e.target.value }))}
                    className="mt-1 h-8 w-full rounded border border-[#D4E2CE] bg-white px-2.5 text-xs"
                  />
                </div>
                <div>
                  <label className="block font-mono text-[10px] font-semibold text-[#55625C]">facility_name</label>
                  <input
                    type="text"
                    value={blockDraft.location}
                    onChange={(e) => setBlockDraft((p) => ({ ...p, location: e.target.value }))}
                    className="mt-1 h-8 w-full rounded border border-[#D4E2CE] bg-white px-2.5 text-xs"
                  />
                </div>
              </div>
              <div className="mt-2.5 flex justify-end gap-2">
                <Button size="sm" variant="ghost" onClick={() => setEditingBlockId(null)}>
                  Cancel
                </Button>
                <Button
                  size="sm"
                  variant="primary"
                  disabled={busyKey === `blk:${editingBlockId}`}
                  onClick={() => void handleSaveBlock(editingBlockId)}
                >
                  <Save className="h-3.5 w-3.5" />
                  Commit Row
                </Button>
              </div>
            </div>
          )}

          {/* JSON Raw Record Inspector */}
          {viewMode === 'json' ? (
            <div className="max-h-[420px] overflow-auto bg-[#172125] p-4 font-mono text-[11.5px] leading-relaxed text-[#D8EBD0]">
              <pre>{JSON.stringify(currentRows, null, 2)}</pre>
            </div>
          ) : (
            /* Spreadsheet Table Grid */
            <div className="max-h-[420px] overflow-auto">
              {activeTable === 'users' && (
                <table className="w-full border-collapse text-left font-mono text-[11.5px]">
                  <thead className="sticky top-0 z-10 bg-[#EFF5EC] text-[10.5px] font-bold uppercase text-[#3C4B44]">
                    <tr className="border-b border-[#D4E2CF]">
                      <th className="w-10 border-r border-[#DCE5DA] px-2.5 py-2 text-center">#</th>
                      <th className="border-r border-[#DCE5DA] px-3 py-2">id (PK)</th>
                      <th className="border-r border-[#DCE5DA] px-3 py-2">username</th>
                      <th className="border-r border-[#DCE5DA] px-3 py-2">operator_id</th>
                      <th className="border-r border-[#DCE5DA] px-3 py-2">user_tier</th>
                      <th className="border-r border-[#DCE5DA] px-3 py-2">phone_number</th>
                      <th className="border-r border-[#DCE5DA] px-3 py-2">password_hash</th>
                      <th className="border-r border-[#DCE5DA] px-3 py-2">last_login_at</th>
                      <th className="px-3 py-2 text-right">actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#EEF3EC]">
                    {tableRows.users.map((u, idx) => {
                      const isSelf = currentUser?.id === u.id;
                      return (
                        <tr
                          key={u.id}
                          className={idx % 2 === 0 ? 'bg-white hover:bg-[#F7FAF5]' : 'bg-[#FAFBF9] hover:bg-[#F4F9F2]'}
                        >
                          <td className="border-r border-[#E6ECE5] px-2.5 py-2 text-center text-[#74817B]">
                            {idx + 1}
                          </td>
                          <td className="border-r border-[#E6ECE5] px-3 py-2 font-semibold text-[#1E2B30]">
                            {u.id}
                          </td>
                          <td className="border-r border-[#E6ECE5] px-3 py-2 text-[#1E2B30]">
                            {u.username}
                          </td>
                          <td className="border-r border-[#E6ECE5] px-3 py-2 font-sans text-[#3C4B44]">
                            {u.operatorId}
                          </td>
                          <td className="border-r border-[#E6ECE5] px-3 py-2">
                            <Badge tone={u.userTier === 'Admin' ? 'green' : 'neutral'}>{u.userTier}</Badge>
                          </td>
                          <td className="border-r border-[#E6ECE5] px-3 py-2">
                            {u.phoneNumber || <NullCell />}
                          </td>
                          <td className="border-r border-[#E6ECE5] px-3 py-2 text-[#55625C]">
                            {u.passwordScheme}$••••
                          </td>
                          <td className="border-r border-[#E6ECE5] px-3 py-2 text-[10.5px] text-[#55625C]">
                            {formatIsoShort(u.lastLoginAt) || <NullCell />}
                          </td>
                          <td className="px-3 py-1.5 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-1">
                              <button
                                type="button"
                                title="Edit Row"
                                onClick={() => {
                                  setEditingUserId(u.id);
                                  setUserDraft({
                                    username: u.username,
                                    operatorId: u.operatorId,
                                    phoneNumber: u.phoneNumber,
                                    newPassword: '',
                                  });
                                }}
                                className="rounded border border-[#DCE5DA] bg-white p-1 text-[#2D6E15] hover:bg-[#EAF4E4]"
                              >
                                <Edit3 className="h-3.5 w-3.5" />
                              </button>
                              {!isSelf && (
                                <button
                                  type="button"
                                  title="Delete Row"
                                  disabled={busyKey === `del-user:${u.id}`}
                                  onClick={() => void handleDeleteUser(u)}
                                  className="rounded border border-[#F3C4C1] bg-white p-1 text-[#C82820] hover:bg-[#FDECEA]"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              )}

              {activeTable === 'scada_systems' && (
                <table className="w-full border-collapse text-left font-mono text-[11.5px]">
                  <thead className="sticky top-0 z-10 bg-[#EFF5EC] text-[10.5px] font-bold uppercase text-[#3C4B44]">
                    <tr className="border-b border-[#D4E2CF]">
                      <th className="w-10 border-r border-[#DCE5DA] px-2.5 py-2 text-center">#</th>
                      <th className="border-r border-[#DCE5DA] px-3 py-2">system_id (PK)</th>
                      <th className="border-r border-[#DCE5DA] px-3 py-2">block_code</th>
                      <th className="border-r border-[#DCE5DA] px-3 py-2">name</th>
                      <th className="border-r border-[#DCE5DA] px-3 py-2">mode / pump</th>
                      <th className="border-r border-[#DCE5DA] px-3 py-2">tank_pct</th>
                      <th className="border-r border-[#DCE5DA] px-3 py-2">esp_link</th>
                      <th className="border-r border-[#DCE5DA] px-3 py-2">eeprom_ver</th>
                      <th className="px-3 py-2 text-right">actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#EEF3EC]">
                    {tableRows.scada_systems.map((b, idx) => (
                      <tr
                        key={b.id}
                        className={idx % 2 === 0 ? 'bg-white hover:bg-[#F7FAF5]' : 'bg-[#FAFBF9] hover:bg-[#F4F9F2]'}
                      >
                        <td className="border-r border-[#E6ECE5] px-2.5 py-2 text-center text-[#74817B]">
                          {idx + 1}
                        </td>
                        <td className="border-r border-[#E6ECE5] px-3 py-2 font-semibold text-[#1E2B30]">
                          {b.id}
                        </td>
                        <td className="border-r border-[#E6ECE5] px-3 py-2">{b.blockCode}</td>
                        <td className="border-r border-[#E6ECE5] px-3 py-2 font-sans">{b.name}</td>
                        <td className="border-r border-[#E6ECE5] px-3 py-2">
                          {b.operatingMode} /{' '}
                          <span className={b.pumpState === 'RUNNING' ? 'font-bold text-[#2D6E15]' : ''}>
                            {b.pumpState}
                          </span>
                        </td>
                        <td className="border-r border-[#E6ECE5] px-3 py-2">{b.tankLevelPct}%</td>
                        <td className="border-r border-[#E6ECE5] px-3 py-2">
                          {b.pairedPairingCode || <NullCell />}
                        </td>
                        <td className="border-r border-[#E6ECE5] px-3 py-2">v{b.eepromVersion}</td>
                        <td className="px-3 py-1.5 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              title="Edit Row"
                              onClick={() => {
                                setEditingBlockId(b.id);
                                setBlockDraft({ blockCode: b.blockCode, name: b.name, location: b.location });
                              }}
                              className="rounded border border-[#DCE5DA] bg-white p-1 text-[#2D6E15] hover:bg-[#EAF4E4]"
                            >
                              <Edit3 className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              title="Delete Row"
                              disabled={busyKey === `del-blk:${b.id}`}
                              onClick={() => void handleDeleteBlock(b)}
                              className="rounded border border-[#F3C4C1] bg-white p-1 text-[#C82820] hover:bg-[#FDECEA]"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}

              {activeTable === 'esp_devices' && (
                <table className="w-full border-collapse text-left font-mono text-[11.5px]">
                  <thead className="sticky top-0 z-10 bg-[#EFF5EC] text-[10.5px] font-bold uppercase text-[#3C4B44]">
                    <tr className="border-b border-[#D4E2CF]">
                      <th className="w-10 border-r border-[#DCE5DA] px-2.5 py-2 text-center">#</th>
                      <th className="border-r border-[#DCE5DA] px-3 py-2">pairing_code (PK)</th>
                      <th className="border-r border-[#DCE5DA] px-3 py-2">device_id</th>
                      <th className="border-r border-[#DCE5DA] px-3 py-2">fw_version</th>
                      <th className="border-r border-[#DCE5DA] px-3 py-2">ip_address</th>
                      <th className="border-r border-[#DCE5DA] px-3 py-2">mac_address</th>
                      <th className="border-r border-[#DCE5DA] px-3 py-2">wifi_ssid</th>
                      <th className="border-r border-[#DCE5DA] px-3 py-2">paired_system_id</th>
                      <th className="px-3 py-2">last_seen_at</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#EEF3EC]">
                    {tableRows.esp_devices.map((d, idx) => (
                      <tr
                        key={d.pairingCode}
                        className={idx % 2 === 0 ? 'bg-white hover:bg-[#F7FAF5]' : 'bg-[#FAFBF9] hover:bg-[#F4F9F2]'}
                      >
                        <td className="border-r border-[#E6ECE5] px-2.5 py-2 text-center text-[#74817B]">
                          {idx + 1}
                        </td>
                        <td className="border-r border-[#E6ECE5] px-3 py-2 font-semibold text-[#1E2B30]">
                          {d.pairingCode}
                        </td>
                        <td className="border-r border-[#E6ECE5] px-3 py-2">{d.deviceId}</td>
                        <td className="border-r border-[#E6ECE5] px-3 py-2">
                          {d.firmwareVersion ? `v${d.firmwareVersion}` : <NullCell />}
                        </td>
                        <td className="border-r border-[#E6ECE5] px-3 py-2">
                          {d.ipAddress || <NullCell />}
                        </td>
                        <td className="border-r border-[#E6ECE5] px-3 py-2">
                          {d.macAddress || <NullCell />}
                        </td>
                        <td className="border-r border-[#E6ECE5] px-3 py-2 font-sans">
                          {d.wifiSsid || <NullCell />}
                        </td>
                        <td className="border-r border-[#E6ECE5] px-3 py-2">
                          {d.pairedSystemId || <NullCell />}
                        </td>
                        <td className="px-3 py-2 text-[10.5px] text-[#55625C]">
                          {formatIsoShort(d.lastSeenAt) || <NullCell />}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}

              {activeTable === 'alarms' && (
                <table className="w-full border-collapse text-left font-mono text-[11.5px]">
                  <thead className="sticky top-0 z-10 bg-[#EFF5EC] text-[10.5px] font-bold uppercase text-[#3C4B44]">
                    <tr className="border-b border-[#D4E2CF]">
                      <th className="w-10 border-r border-[#DCE5DA] px-2.5 py-2 text-center">#</th>
                      <th className="border-r border-[#DCE5DA] px-3 py-2">id (PK)</th>
                      <th className="border-r border-[#DCE5DA] px-3 py-2">severity</th>
                      <th className="border-r border-[#DCE5DA] px-3 py-2">status</th>
                      <th className="border-r border-[#DCE5DA] px-3 py-2">equipment_name</th>
                      <th className="border-r border-[#DCE5DA] px-3 py-2">description</th>
                      <th className="px-3 py-2">timestamp</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#EEF3EC]">
                    {tableRows.alarms.map((a, idx) => (
                      <tr
                        key={a.id}
                        className={idx % 2 === 0 ? 'bg-white hover:bg-[#F7FAF5]' : 'bg-[#FAFBF9] hover:bg-[#F4F9F2]'}
                      >
                        <td className="border-r border-[#E6ECE5] px-2.5 py-2 text-center text-[#74817B]">{idx + 1}</td>
                        <td className="border-r border-[#E6ECE5] px-3 py-2 font-semibold">{a.id}</td>
                        <td className="border-r border-[#E6ECE5] px-3 py-2">
                          <Badge tone={a.severity === 'Critical' ? 'red' : 'orange'}>{a.severity}</Badge>
                        </td>
                        <td className="border-r border-[#E6ECE5] px-3 py-2">
                          <Badge tone={a.status === 'Resolved' ? 'green' : 'orange'}>{a.status}</Badge>
                        </td>
                        <td className="border-r border-[#E6ECE5] px-3 py-2 font-sans">{a.equipmentName}</td>
                        <td className="border-r border-[#E6ECE5] px-3 py-2 font-sans text-[#55625C]">{a.description}</td>
                        <td className="px-3 py-2 text-[10.5px] text-[#55625C]">{a.timestamp}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}

              {activeTable === 'valve_logs' && (
                <table className="w-full border-collapse text-left font-mono text-[11.5px]">
                  <thead className="sticky top-0 z-10 bg-[#EFF5EC] text-[10.5px] font-bold uppercase text-[#3C4B44]">
                    <tr className="border-b border-[#D4E2CF]">
                      <th className="w-10 border-r border-[#DCE5DA] px-2.5 py-2 text-center">#</th>
                      <th className="border-r border-[#DCE5DA] px-3 py-2">id (PK)</th>
                      <th className="border-r border-[#DCE5DA] px-3 py-2">block_name</th>
                      <th className="border-r border-[#DCE5DA] px-3 py-2">valve_label</th>
                      <th className="border-r border-[#DCE5DA] px-3 py-2">action</th>
                      <th className="border-r border-[#DCE5DA] px-3 py-2">actor</th>
                      <th className="px-3 py-2">timestamp</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#EEF3EC]">
                    {tableRows.valve_logs.map((v, idx) => (
                      <tr
                        key={v.id}
                        className={idx % 2 === 0 ? 'bg-white hover:bg-[#F7FAF5]' : 'bg-[#FAFBF9] hover:bg-[#F4F9F2]'}
                      >
                        <td className="border-r border-[#E6ECE5] px-2.5 py-2 text-center text-[#74817B]">{idx + 1}</td>
                        <td className="border-r border-[#E6ECE5] px-3 py-2 font-semibold">{v.id}</td>
                        <td className="border-r border-[#E6ECE5] px-3 py-2 font-sans">{v.blockName}</td>
                        <td className="border-r border-[#E6ECE5] px-3 py-2 font-sans">{v.valveLabel}</td>
                        <td className="border-r border-[#E6ECE5] px-3 py-2">{v.action}</td>
                        <td className="border-r border-[#E6ECE5] px-3 py-2 font-sans">{v.actor}</td>
                        <td className="px-3 py-2 text-[10.5px] text-[#55625C]">{v.timestamp}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}

              {activeTable === 'activities' && (
                <table className="w-full border-collapse text-left font-mono text-[11.5px]">
                  <thead className="sticky top-0 z-10 bg-[#EFF5EC] text-[10.5px] font-bold uppercase text-[#3C4B44]">
                    <tr className="border-b border-[#D4E2CF]">
                      <th className="w-10 border-r border-[#DCE5DA] px-2.5 py-2 text-center">#</th>
                      <th className="border-r border-[#DCE5DA] px-3 py-2">id (PK)</th>
                      <th className="border-r border-[#DCE5DA] px-3 py-2">actor</th>
                      <th className="border-r border-[#DCE5DA] px-3 py-2">action</th>
                      <th className="border-r border-[#DCE5DA] px-3 py-2">target</th>
                      <th className="border-r border-[#DCE5DA] px-3 py-2">category</th>
                      <th className="px-3 py-2">timestamp</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#EEF3EC]">
                    {tableRows.activities.map((act, idx) => (
                      <tr
                        key={act.id}
                        className={idx % 2 === 0 ? 'bg-white hover:bg-[#F7FAF5]' : 'bg-[#FAFBF9] hover:bg-[#F4F9F2]'}
                      >
                        <td className="border-r border-[#E6ECE5] px-2.5 py-2 text-center text-[#74817B]">{idx + 1}</td>
                        <td className="border-r border-[#E6ECE5] px-3 py-2 font-semibold">{act.id}</td>
                        <td className="border-r border-[#E6ECE5] px-3 py-2 font-sans">{act.actor}</td>
                        <td className="border-r border-[#E6ECE5] px-3 py-2 font-sans">{act.action}</td>
                        <td className="border-r border-[#E6ECE5] px-3 py-2 font-sans">{act.target}</td>
                        <td className="border-r border-[#E6ECE5] px-3 py-2">{act.category}</td>
                        <td className="px-3 py-2 text-[10.5px] text-[#55625C]">{act.timestamp}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}

              {currentRows.length === 0 && (
                <div className="p-6 text-center font-mono text-xs text-[#74817B]">
                  (0 rows matching query in {activeMeta.sqlName})
                </div>
              )}
            </div>
          )}

          {/* Server-Side LIMIT/OFFSET Pagination Footer */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#E3ECE0] bg-[#FAFBF9] px-4 py-2 font-mono text-[11px] text-[#55625C]">
            <span>
              {totalMatchingRows === 0
                ? '0 rows'
                : `Showing ${rowOffset + 1}–${rowOffset + currentRows.length} of ${totalMatchingRows.toLocaleString()} rows`}
            </span>
            <div className="flex items-center gap-2">
              <label className="flex items-center gap-1 text-[10.5px]">
                Rows/page:
                <select
                  value={pageSize}
                  onChange={(e) => {
                    setPageSize(Number(e.target.value));
                    setPage(1);
                  }}
                  className="rounded border border-[#DCE3DD] bg-white px-1.5 py-0.5 text-[11px] text-[#1E2B30]"
                >
                  <option value={25}>25</option>
                  <option value={50}>50</option>
                  <option value={100}>100</option>
                </select>
              </label>
              <Button
                size="sm"
                variant="secondary"
                disabled={activePage <= 1 || loading}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
              >
                <ChevronLeft className="h-3.5 w-3.5" />
                Prev
              </Button>
              <span className="px-1 font-semibold text-[#1E2B30]">
                Page {activePage} / {totalPages}
              </span>
              <Button
                size="sm"
                variant="secondary"
                disabled={activePage >= totalPages || loading}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              >
                Next
                <ChevronRight className="h-3.5 w-3.5" />
              </Button>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
};
