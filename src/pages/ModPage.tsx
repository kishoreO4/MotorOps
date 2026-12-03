import React, { useEffect, useState } from 'react';
import {
  Cpu,
  Eye,
  EyeOff,
  LayoutGrid,
  Lock,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  ShieldCheck,
  Sliders,
  Trash2,
  Unlock,
  Wrench,
} from 'lucide-react';
import { useApp } from '../app/AppContext';
import { Badge } from '../components/ui/Badge';
import { Button } from '../components/ui/Button';
import { PageHeader } from '../components/ui/PageHeader';
import { Select } from '../components/ui/Select';
import type {
  AppSectionKey,
  ModEspModuleSettings,
  ModHiddenOptions,
  PinAssignment,
} from '../types/domain';

type ModTab = 'sections' | 'options' | 'esp' | 'pins';

const SECTION_DEFINITIONS: Array<{
  key: AppSectionKey;
  label: string;
  route: string;
  description: string;
}> = [
  {
    key: 'waterUsage',
    label: 'Water Usage & Limits',
    route: '/water-usage',
    description: 'Disable house consumption counters, burst alerts, and quota cutoff controls.',
  },
  {
    key: 'schedules',
    label: 'Scheduled Valves',
    route: '/schedules',
    description: 'Disable scheduled valve open/close windows and WLC timing page.',
  },
  {
    key: 'equipment',
    label: 'Equipment & Nodes',
    route: '/equipment',
    description: 'Disable asset inventory cards and controller inspection views.',
  },
  {
    key: 'pairDevice',
    label: 'Add / Pair Device',
    route: '/pair-device',
    description: 'Disable Wi-Fi hardware scanning, SoftAP pairing, and router setup tools.',
  },
  {
    key: 'energy',
    label: 'Energy Monitor',
    route: '/energy',
    description: 'Disable multi-block kWh energy cost and power factor analytics.',
  },
  {
    key: 'analytics',
    label: 'Analytics',
    route: '/analytics',
    description: 'Disable historical level, electrical, and pump flow telemetry charts.',
  },
  {
    key: 'alerts',
    label: 'Alerts',
    route: '/alerts',
    description: 'Disable alarm log browsing, acknowledgement, and resolution controls.',
  },
  {
    key: 'reports',
    label: 'Reports',
    route: '/reports',
    description: 'Disable generated CSV/summary reports and excess water notices.',
  },
];

const OPTION_DEFINITIONS: Array<{
  key: keyof ModHiddenOptions;
  label: string;
  description: string;
}> = [
  {
    key: 'configureToolbar',
    label: 'Hide Configure Button & Toolbar (Live Ops)',
    description:
      'Locks Live Operations to read-only telemetry header by hiding Configure, Add Block, and AUTO/MANUAL bar.',
  },
  {
    key: 'manualMotorControls',
    label: 'Hide Manual Motor, Flow & Valve Toggles',
    description:
      'Turns tank valves and pump schematic into display-only monitoring so operators cannot manually toggle hardware.',
  },
  {
    key: 'pumpTimingCard',
    label: 'Hide Pump Timing & Protection Card (Live Ops)',
    description:
      'Hides WLC, Cyclic, Sequential, Schedule, and V/I limit editors on the Live Operations page.',
  },
  {
    key: 'energySectionOnOps',
    label: 'Hide Energy Panel on Live Operations',
    description: 'Hides Apparent Power, Power Factor, kWh, and Runtime summary cards from Live Ops.',
  },
  {
    key: 'trendChartOnOps',
    label: 'Hide Live Trend Chart on Live Operations',
    description: 'Hides the real-time tank & motor power line chart on Live Operations.',
  },
  {
    key: 'valveSnapshotLog',
    label: 'Hide Valve Snapshot Log',
    description: 'Hides valve event history cards and CSV export at the bottom of Live Operations.',
  },
  {
    key: 'houseQuotaActions',
    label: 'Hide House Supply & Quota Action Buttons',
    description:
      'Hides resident supply switches and add/remove house buttons in the tank schematic and Home view.',
  },
  {
    key: 'routerSetupBanner',
    label: 'Hide Top Router Setup Prompt Banner',
    description: 'Suppresses the top "First time setting up? Start with Router Setup Guide" banner.',
  },
];

const GPIO_PINS = [
  'GPIO2 (D4)',
  'GPIO4 (D2)',
  'GPIO5 (D1)',
  'GPIO12 (D6)',
  'GPIO13 (D7)',
  'GPIO14 (D5)',
  'GPIO15 (D8)',
  'GPIO16 (RX2)',
  'GPIO17 (TX2)',
  'GPIO18',
  'GPIO19',
  'GPIO21',
  'GPIO22',
  'GPIO23',
  'GPIO25',
  'GPIO26',
  'GPIO27',
  'GPIO32',
  'GPIO33',
  'GPIO34 (ADC)',
  'GPIO35 (ADC)',
  'GPIO36 (VP)',
  'GPIO39 (VN)',
];

const PIN_ROLES = [
  { value: 'MOTOR_1_RELAY', label: 'Motor 1 Primary Relay' },
  { value: 'MOTOR_2_RELAY', label: 'Motor 2 Relay' },
  { value: 'MOTOR_3_RELAY', label: 'Motor 3 Relay' },
  { value: 'VALVE_101_SUCTION', label: 'Suction Valve (VLV-101)' },
  { value: 'VALVE_102_TRANSFER', label: 'Transfer Valve (VLV-102)' },
  { value: 'VALVE_103_OUTLET', label: 'House Outlet Valve (VLV-103)' },
  { value: 'HOUSE_SUPPLY_VALVE', label: 'House Supply Solenoid' },
  { value: 'ULTRASONIC_TRIG', label: 'Ultrasonic Trigger (TRIG)' },
  { value: 'ULTRASONIC_ECHO', label: 'Ultrasonic Echo (ECHO)' },
  { value: 'FLOW_SENSOR', label: 'Water Flow Pulse Sensor' },
  { value: 'VOLTAGE_SENSOR', label: 'AC Line Voltage Sensor' },
  { value: 'CURRENT_SENSOR', label: 'CT Motor Current Sensor' },
  { value: 'FLOAT_HIGH', label: 'Float Switch High Level' },
  { value: 'FLOAT_LOW', label: 'Float Switch Dry Cutoff' },
  { value: 'STATUS_LED', label: 'Controller Status LED' },
];

export const ModPage: React.FC = () => {
  const {
    modConfig,
    modUnlocked,
    unlockMod,
    lockMod,
    loadModState,
    updateModConfig,
    upsertModEspModule,
    removeModEspModule,
    updateModDevicePins,
    sendModDeviceCommand,
    discoveredEsps,
    scadaSystems,
  } = useApp();

  const blocks = Object.values(scadaSystems);

  // Admin unlock form state
  const [adminUserId, setAdminUserId] = useState('');
  const [adminPassword, setAdminPassword] = useState('');
  const [showPass, setShowPass] = useState(false);
  const [unlocking, setUnlocking] = useState(false);
  const [unlockError, setUnlockError] = useState('');

  // Unlocked console state
  const [activeTab, setActiveTab] = useState<ModTab>('sections');
  const [busyKey, setBusyKey] = useState<string | null>(null);

  // Add/Edit ESP Module draft
  const [modModuleId, setModModuleId] = useState('');
  const [modName, setModName] = useState('');
  const [modBoardType, setModBoardType] = useState<ModEspModuleSettings['boardType']>('ESP32');
  const [modSystemId, setModSystemId] = useState(blocks[0]?.systemId ?? '');
  const [modIpAddress, setModIpAddress] = useState('');
  const [modMacAddress, setModMacAddress] = useState('');
  const [modEnabled, setModEnabled] = useState(true);
  const [savingModule, setSavingModule] = useState(false);

  // Pin mapping editor state (derived cleanly without setState in useEffect)
  const availableModuleCodes = Array.from(
    new Set([
      ...discoveredEsps.map((d) => d.pairingCode),
      ...Object.keys(modConfig.espModules),
    ])
  );
  const [selectedPinDeviceCode, setSelectedPinDeviceCode] = useState<string>('');
  const activePinDeviceCode =
    selectedPinDeviceCode && availableModuleCodes.includes(selectedPinDeviceCode)
      ? selectedPinDeviceCode
      : (availableModuleCodes[0] ?? '');

  const basePinRows: PinAssignment[] = (() => {
    if (!activePinDeviceCode) return [];
    const dev = discoveredEsps.find(
      (d) => d.pairingCode.toUpperCase() === activePinDeviceCode.toUpperCase()
    );
    if (dev?.pinAssignments && dev.pinAssignments.length > 0) {
      return dev.pinAssignments.map((p) => ({
        ...p,
        enabled: p.enabled ?? true,
        activeLow: p.activeLow ?? false,
      }));
    }
    return [
      { pin: 'GPIO14 (D5)', role: 'MOTOR_1_RELAY', label: 'Primary Relay', enabled: true, activeLow: false },
      { pin: 'GPIO27', role: 'ULTRASONIC_TRIG', label: 'Tank Sensor Trig', enabled: true, activeLow: false },
      { pin: 'GPIO26', role: 'ULTRASONIC_ECHO', label: 'Tank Sensor Echo', enabled: true, activeLow: false },
    ];
  })();

  const [pinEditState, setPinEditState] = useState<{ code: string; rows: PinAssignment[] } | null>(
    null
  );
  const pinDraft =
    pinEditState && pinEditState.code === activePinDeviceCode ? pinEditState.rows : basePinRows;
  const updatePinDraft = (updater: (prev: PinAssignment[]) => PinAssignment[]) => {
    setPinEditState({ code: activePinDeviceCode, rows: updater(pinDraft) });
  };
  const [savingPins, setSavingPins] = useState(false);

  useEffect(() => {
    if (!modUnlocked) return;
    void loadModState().catch(() => {});
  }, [modUnlocked, loadModState]);

  const handleUnlockSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setUnlockError('');
    setUnlocking(true);
    try {
      await unlockMod(adminUserId, adminPassword);
      setAdminPassword('');
    } catch (err) {
      setUnlockError(
        err instanceof Error ? err.message : 'Only an Admin User ID and password can unlock Mod.'
      );
    } finally {
      setUnlocking(false);
    }
  };

  const handleToggleSection = async (key: AppSectionKey) => {
    setBusyKey(`sec:${key}`);
    try {
      await updateModConfig({
        disabledSections: {
          [key]: !modConfig.disabledSections[key],
        } as Record<AppSectionKey, boolean>,
      });
    } finally {
      setBusyKey(null);
    }
  };

  const handleToggleOption = async (key: keyof ModHiddenOptions) => {
    setBusyKey(`opt:${key}`);
    try {
      await updateModConfig({
        hiddenOptions: {
          [key]: !modConfig.hiddenOptions[key],
        } as Partial<ModHiddenOptions>,
      });
    } finally {
      setBusyKey(null);
    }
  };

  const handleSaveModule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!modName.trim() && !modModuleId.trim()) return;
    setSavingModule(true);
    try {
      const res = await upsertModEspModule({
        moduleId: modModuleId.trim() || undefined,
        name: modName.trim() || modModuleId.trim(),
        boardType: modBoardType,
        enabled: modEnabled,
        systemId: modSystemId || undefined,
        ipAddress: modIpAddress.trim() || undefined,
        macAddress: modMacAddress.trim() || undefined,
      });
      setSelectedPinDeviceCode(res.module.moduleId);
      setModModuleId('');
      setModName('');
      setModIpAddress('');
      setModMacAddress('');
      setModEnabled(true);
    } finally {
      setSavingModule(false);
    }
  };

  const handleToggleModuleEnabled = async (mod: ModEspModuleSettings) => {
    setBusyKey(`mod:${mod.moduleId}`);
    try {
      await upsertModEspModule({
        moduleId: mod.moduleId,
        name: mod.name,
        boardType: mod.boardType,
        enabled: !mod.enabled,
        systemId: mod.systemId,
        ipAddress: mod.ipAddress,
        macAddress: mod.macAddress,
        features: mod.features,
      });
    } finally {
      setBusyKey(null);
    }
  };

  const handleToggleModuleFeature = async (
    mod: ModEspModuleSettings,
    feat: keyof ModEspModuleSettings['features']
  ) => {
    setBusyKey(`feat:${mod.moduleId}:${feat}`);
    try {
      await upsertModEspModule({
        moduleId: mod.moduleId,
        name: mod.name,
        boardType: mod.boardType,
        enabled: mod.enabled,
        systemId: mod.systemId,
        features: {
          ...mod.features,
          [feat]: !mod.features[feat],
        },
      });
    } finally {
      setBusyKey(null);
    }
  };

  const handleSavePins = async () => {
    if (!activePinDeviceCode) return;
    setSavingPins(true);
    try {
      await updateModDevicePins(activePinDeviceCode, pinDraft);
      setPinEditState(null);
    } finally {
      setSavingPins(false);
    }
  };

  if (!modUnlocked) {
    return (
      <div className="space-y-4">
        <PageHeader
          eyebrow="Admin Restricted"
          title="Mod"
          subtitle="Protected workspace overrides, section switches, ESP modules, and GPIO pin controls."
          right={
            <Badge tone="orange" dot>
              Locked
            </Badge>
          }
        />

        <div className="mx-auto max-w-md overflow-hidden rounded-xl border border-[#C8DFBD] bg-white shadow-[0_6px_20px_rgba(38,52,58,0.08)]">
          <div className="gsv-section-head flex items-center justify-between px-4 py-3">
            <div className="flex items-center gap-2">
              <Lock className="h-4 w-4 text-[#2D6E15]" />
              <h2 className="gsv-heading">Admin Authentication Required</h2>
            </div>
            <Badge tone="neutral">Admin Only</Badge>
          </div>

          <form onSubmit={(e) => void handleUnlockSubmit(e)} className="space-y-3.5 p-5">
            <p className="text-xs leading-relaxed text-[#55625C]">
              Sign in with an <strong className="text-[#1E2B30]">Admin User ID and Password</strong>{' '}
              to unlock hidden UI controls, section toggles, ESP controller modules, and GPIO pin
              assignments.
            </p>

            <div>
              <label htmlFor="mod-admin-userid" className="block text-xs font-semibold text-[#26343A]">
                Admin User ID
              </label>
              <input
                id="mod-admin-userid"
                type="text"
                required
                autoComplete="username"
                value={adminUserId}
                onChange={(e) => setAdminUserId(e.target.value)}
                placeholder="Enter Admin User ID"
                className="mt-1 h-9 w-full rounded-md border border-[#DCE3DD] bg-[#FAFBF9] px-3 text-xs text-[#26343A] focus:border-[#4E9B2A] focus:outline-none"
              />
            </div>

            <div>
              <label htmlFor="mod-admin-password" className="block text-xs font-semibold text-[#26343A]">
                Admin Password
              </label>
              <div className="relative mt-1">
                <input
                  id="mod-admin-password"
                  type={showPass ? 'text' : 'password'}
                  required
                  autoComplete="current-password"
                  value={adminPassword}
                  onChange={(e) => setAdminPassword(e.target.value)}
                  placeholder="Enter Admin Password"
                  className="h-9 w-full rounded-md border border-[#DCE3DD] bg-[#FAFBF9] pl-3 pr-9 text-xs text-[#26343A] focus:border-[#4E9B2A] focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => setShowPass((v) => !v)}
                  aria-label={showPass ? 'Hide password' : 'Show password'}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#74817B] hover:text-[#26343A]"
                >
                  {showPass ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                </button>
              </div>
            </div>

            {unlockError && (
              <div className="rounded-md border border-[#F3C4C1] bg-[#FDECEA] px-3 py-2 text-xs text-[#A82019]">
                {unlockError}
              </div>
            )}

            <Button type="submit" variant="primary" className="w-full" disabled={unlocking}>
              <Unlock className="h-3.5 w-3.5" />
              {unlocking ? 'Verifying Admin…' : 'Unlock Mod'}
            </Button>
          </form>
        </div>
      </div>
    );
  }

  const espModulesList = Object.values(modConfig.espModules);

  return (
    <div className="space-y-3 sm:space-y-3.5">
      <PageHeader
        eyebrow="Admin Console"
        title="Mod"
        subtitle="Disable sections, hide options, manage ESP modules, and remap controller pins live."
        right={
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone="green" dot>
              Unlocked
            </Badge>
            <Button size="sm" variant="secondary" onClick={lockMod}>
              <Lock className="h-3.5 w-3.5 text-[#D1602D]" />
              Lock Mod
            </Button>
          </div>
        }
      />

      {/* Mod Navigation Tabs */}
      <div className="grid grid-cols-2 gap-1.5 rounded-lg border border-[#D4E2CF] bg-white p-1.5 sm:grid-cols-4">
        {(
          [
            { id: 'sections', label: 'Disable Sections', icon: LayoutGrid },
            { id: 'options', label: 'Hide Options', icon: Sliders },
            { id: 'esp', label: 'ESP Modules', icon: Cpu },
            { id: 'pins', label: 'Pin Mapping', icon: Wrench },
          ] as const
        ).map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`flex cursor-pointer items-center justify-center gap-2 rounded-md px-3 py-2 text-xs font-semibold transition-colors ${
                active
                  ? 'bg-[#4E9B2A] text-white shadow-xs'
                  : 'text-[#55625C] hover:bg-[#F3FAF0] hover:text-[#1E2B30]'
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* Tab 1: Disable Entire Sections */}
      {activeTab === 'sections' && (
        <section className="rounded-lg border border-[#D4E2CF] bg-white p-4">
          <div className="gsv-section-head -mx-4 -mt-4 mb-3.5 flex items-center justify-between rounded-t-[7px] px-4 py-3">
            <div className="flex items-center gap-2">
              <LayoutGrid className="h-4 w-4 text-[#2D6E15]" />
              <h2 className="gsv-heading">Workspace Sections (Enable / Disable)</h2>
            </div>
            <Badge tone="neutral">
              {Object.values(modConfig.disabledSections).filter(Boolean).length} Disabled
            </Badge>
          </div>
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            {SECTION_DEFINITIONS.map((sec) => {
              const isDisabled = Boolean(modConfig.disabledSections[sec.key]);
              return (
                <div
                  key={sec.key}
                  className={`flex items-start justify-between gap-3 rounded-lg border p-3 ${
                    isDisabled
                      ? 'border-[#F3C4C1] bg-[#FDECEA]/50'
                      : 'border-[#DCE5DA] bg-[#FAFBF9]'
                  }`}
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-bold text-[#1E2B30]">{sec.label}</span>
                      <Badge tone={isDisabled ? 'red' : 'green'}>
                        {isDisabled ? 'Disabled' : 'Active'}
                      </Badge>
                    </div>
                    <p className="mt-1 text-[11px] text-[#55625C]">{sec.description}</p>
                    <p className="mt-0.5 font-mono text-[10px] text-[#74817B]">{sec.route}</p>
                  </div>
                  <Button
                    size="sm"
                    variant={isDisabled ? 'primary' : 'warning'}
                    disabled={busyKey === `sec:${sec.key}`}
                    onClick={() => void handleToggleSection(sec.key)}
                  >
                    {isDisabled ? 'Enable' : 'Disable'}
                  </Button>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Tab 2: Hide Options */}
      {activeTab === 'options' && (
        <section className="rounded-lg border border-[#D4E2CF] bg-white p-4">
          <div className="gsv-section-head -mx-4 -mt-4 mb-3.5 flex items-center justify-between rounded-t-[7px] px-4 py-3">
            <div className="flex items-center gap-2">
              <Sliders className="h-4 w-4 text-[#2D6E15]" />
              <h2 className="gsv-heading">Hide App Options &amp; Controls</h2>
            </div>
            <Badge tone="neutral">
              {Object.values(modConfig.hiddenOptions).filter(Boolean).length} Hidden
            </Badge>
          </div>
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            {OPTION_DEFINITIONS.map((opt) => {
              const hidden = Boolean(modConfig.hiddenOptions[opt.key]);
              return (
                <div
                  key={opt.key}
                  className={`flex items-start justify-between gap-3 rounded-lg border p-3 ${
                    hidden
                      ? 'border-[#EDC8B6] bg-[#FCEFE8]/50'
                      : 'border-[#DCE5DA] bg-[#FAFBF9]'
                  }`}
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-bold text-[#1E2B30]">{opt.label}</span>
                      <Badge tone={hidden ? 'orange' : 'green'}>
                        {hidden ? 'Hidden' : 'Visible'}
                      </Badge>
                    </div>
                    <p className="mt-1 text-[11px] text-[#55625C]">{opt.description}</p>
                  </div>
                  <Button
                    size="sm"
                    variant={hidden ? 'primary' : 'secondary'}
                    disabled={busyKey === `opt:${opt.key}`}
                    onClick={() => void handleToggleOption(opt.key)}
                  >
                    {hidden ? 'Show' : 'Hide'}
                  </Button>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Tab 3: ESP Modules */}
      {activeTab === 'esp' && (
        <div className="space-y-3.5">
          <section className="rounded-lg border border-[#D4E2CF] bg-white p-4">
            <div className="gsv-section-head -mx-4 -mt-4 mb-3.5 flex items-center justify-between rounded-t-[7px] px-4 py-3">
              <div className="flex items-center gap-2">
                <Cpu className="h-4 w-4 text-[#2D6E15]" />
                <h2 className="gsv-heading">Register / Link ESP Module</h2>
              </div>
              <Badge tone="neutral">App + Device Sync</Badge>
            </div>

            <form
              onSubmit={(e) => void handleSaveModule(e)}
              className="grid grid-cols-1 gap-2.5 sm:grid-cols-6"
            >
              <div className="sm:col-span-2">
                <label className="block text-[10.5px] font-medium text-[#55625C]">
                  Module / Pairing ID
                </label>
                <input
                  type="text"
                  value={modModuleId}
                  onChange={(e) => setModModuleId(e.target.value)}
                  placeholder="e.g. GSV-ESP1 or VARMA-RFID"
                  className="mt-1 h-8 w-full rounded border border-[#DCE3DD] bg-[#FAFBF9] px-2.5 font-mono text-xs text-[#26343A] focus:border-[#4E9B2A] focus:outline-none"
                />
              </div>

              <div className="sm:col-span-2">
                <label className="block text-[10.5px] font-medium text-[#55625C]">
                  Controller Name *
                </label>
                <input
                  type="text"
                  required
                  value={modName}
                  onChange={(e) => setModName(e.target.value)}
                  placeholder="e.g. VARMA RFID SYSTEM"
                  className="mt-1 h-8 w-full rounded border border-[#DCE3DD] bg-[#FAFBF9] px-2.5 text-xs text-[#26343A] focus:border-[#4E9B2A] focus:outline-none"
                />
              </div>

              <div className="sm:col-span-1">
                <label className="block text-[10.5px] font-medium text-[#55625C]">Board</label>
                <Select
                  size="sm"
                  wrapperClassName="mt-1 w-full"
                  value={modBoardType}
                  onChange={(e) =>
                    setModBoardType(e.target.value as ModEspModuleSettings['boardType'])
                  }
                >
                  <option value="ESP32">ESP32</option>
                  <option value="ESP8266">ESP8266</option>
                  <option value="RP2040-W">RP2040-W</option>
                </Select>
              </div>

              <div className="sm:col-span-1">
                <label className="block text-[10.5px] font-medium text-[#55625C]">
                  Assign Block
                </label>
                <Select
                  size="sm"
                  wrapperClassName="mt-1 w-full"
                  value={modSystemId}
                  onChange={(e) => setModSystemId(e.target.value)}
                >
                  <option value="">Unlinked</option>
                  {blocks.map((b) => (
                    <option key={b.systemId} value={b.systemId}>
                      {b.blockCode}
                    </option>
                  ))}
                </Select>
              </div>

              <div className="sm:col-span-2">
                <label className="block text-[10.5px] font-medium text-[#55625C]">
                  Device IP (LAN or 192.168.4.1)
                </label>
                <input
                  type="text"
                  value={modIpAddress}
                  onChange={(e) => setModIpAddress(e.target.value)}
                  placeholder="192.168.1.120 or 192.168.4.1"
                  className="mt-1 h-8 w-full rounded border border-[#DCE3DD] bg-[#FAFBF9] px-2.5 font-mono text-xs text-[#26343A] focus:border-[#4E9B2A] focus:outline-none"
                />
              </div>

              <div className="sm:col-span-2">
                <label className="block text-[10.5px] font-medium text-[#55625C]">
                  MAC Address (Optional)
                </label>
                <input
                  type="text"
                  value={modMacAddress}
                  onChange={(e) => setModMacAddress(e.target.value)}
                  placeholder="AA:BB:CC:DD:EE:FF"
                  className="mt-1 h-8 w-full rounded border border-[#DCE3DD] bg-[#FAFBF9] px-2.5 font-mono text-xs text-[#26343A] focus:border-[#4E9B2A] focus:outline-none"
                />
              </div>

              <div className="flex items-end gap-2 sm:col-span-2">
                <label className="flex h-8 flex-1 cursor-pointer items-center gap-2 rounded border border-[#DCE3DD] bg-[#FAFBF9] px-2.5 text-xs text-[#26343A]">
                  <input
                    type="checkbox"
                    checked={modEnabled}
                    onChange={(e) => setModEnabled(e.target.checked)}
                    className="accent-[#4E9B2A]"
                  />
                  Module Enabled
                </label>
                <Button type="submit" size="sm" variant="primary" disabled={savingModule}>
                  <Plus className="h-3.5 w-3.5" />
                  {savingModule ? 'Saving…' : 'Save Module'}
                </Button>
              </div>
            </form>
          </section>

          <section className="rounded-lg border border-[#D4E2CF] bg-white p-4">
            <div className="gsv-section-head -mx-4 -mt-4 mb-3.5 flex items-center justify-between rounded-t-[7px] px-4 py-3">
              <div className="flex items-center gap-2">
                <ShieldCheck className="h-4 w-4 text-[#2D6E15]" />
                <h2 className="gsv-heading">
                  Configured ESP Modules ({espModulesList.length})
                </h2>
              </div>
              <span className="text-[11px] text-[#55625C]">
                Disabling a module blocks pump/valve commands &amp; pushes hold to ESP
              </span>
            </div>

            {espModulesList.length === 0 && discoveredEsps.length === 0 ? (
              <div className="rounded-lg border border-dashed border-[#C8DFBD] bg-[#FAFBF9] p-6 text-center text-xs text-[#74817B]">
                No ESP modules configured yet. Add one above or scan/pair a hardware controller.
              </div>
            ) : (
              <div className="space-y-3">
                {espModulesList.map((mod) => {
                  const linkedBlock = mod.systemId ? scadaSystems[mod.systemId] : undefined;
                  return (
                    <div
                      key={mod.moduleId}
                      className={`rounded-lg border p-3.5 ${
                        mod.enabled
                          ? 'border-[#C8DFBD] bg-[#FAFBF9]'
                          : 'border-[#F3C4C1] bg-[#FDECEA]/45'
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="rounded border border-[#DCE3DD] bg-white px-2 py-0.5 font-mono text-xs font-bold text-[#1E2B30]">
                            {mod.moduleId}
                          </span>
                          <span className="text-xs font-bold text-[#1E2B30]">{mod.name}</span>
                          <Badge tone="neutral">{mod.boardType}</Badge>
                          <Badge tone={mod.enabled ? 'green' : 'red'} dot>
                            {mod.enabled ? 'Enabled' : 'Disabled'}
                          </Badge>
                          {linkedBlock && (
                            <Badge tone="green">Block: {linkedBlock.blockCode}</Badge>
                          )}
                          {mod.ipAddress && (
                            <span className="font-mono text-[11px] text-[#55625C]">
                              {mod.ipAddress}
                            </span>
                          )}
                        </div>

                        <div className="flex flex-wrap items-center gap-1.5">
                          <Button
                            size="sm"
                            variant={mod.enabled ? 'warning' : 'primary'}
                            disabled={busyKey === `mod:${mod.moduleId}`}
                            onClick={() => void handleToggleModuleEnabled(mod)}
                          >
                            {mod.enabled ? 'Disable' : 'Enable'}
                          </Button>
                          <Button
                            size="sm"
                            variant="secondary"
                            onClick={() => {
                              setSelectedPinDeviceCode(mod.moduleId);
                              setActiveTab('pins');
                            }}
                          >
                            <Wrench className="h-3.5 w-3.5" />
                            Pins
                          </Button>
                          <Button
                            size="sm"
                            variant="secondary"
                            onClick={() =>
                              void sendModDeviceCommand(mod.moduleId, 'SYNC_CONFIG', mod.ipAddress)
                            }
                          >
                            <RefreshCw className="h-3.5 w-3.5" />
                            Sync
                          </Button>
                          <Button
                            size="sm"
                            variant="secondary"
                            onClick={() =>
                              void sendModDeviceCommand(mod.moduleId, 'REBOOT', mod.ipAddress)
                            }
                          >
                            <RotateCcw className="h-3.5 w-3.5" />
                            Reboot
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => void removeModEspModule(mod.moduleId)}
                            title="Delete ESP module"
                          >
                            <Trash2 className="h-3.5 w-3.5 text-[#C82820]" />
                          </Button>
                        </div>
                      </div>

                      {/* Sub-module Hardware Feature Flags */}
                      <div className="mt-3 flex flex-wrap gap-2 border-t border-[#E6ECE5] pt-2.5">
                        {(
                          [
                            ['ultrasonic', 'Ultrasonic'],
                            ['flowSensor', 'Flow Sensor'],
                            ['voltageCurrent', 'V / I Monitor'],
                            ['relays', 'Motor Relays'],
                            ['valves', 'Solenoid Valves'],
                            ['eepromSync', 'EEPROM Sync'],
                          ] as const
                        ).map(([featKey, featLabel]) => {
                          const on = mod.features[featKey];
                          return (
                            <button
                              key={featKey}
                              type="button"
                              disabled={busyKey === `feat:${mod.moduleId}:${featKey}`}
                              onClick={() => void handleToggleModuleFeature(mod, featKey)}
                              className={`cursor-pointer rounded border px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                                on
                                  ? 'border-[#C8DFBD] bg-[#EAF4E4] text-[#2D6E15]'
                                  : 'border-[#E3E9E4] bg-white text-[#74817B] line-through'
                              }`}
                            >
                              {featLabel}: {on ? 'ON' : 'OFF'}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  );
                })}

                {discoveredEsps
                  .filter((d) => !modConfig.espModules[d.pairingCode.toUpperCase()])
                  .map((dev) => (
                    <div
                      key={dev.pairingCode}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#DCE5DA] bg-white p-3 text-xs"
                    >
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono font-bold text-[#1E2B30]">
                          {dev.pairingCode}
                        </span>
                        <span className="text-[#55625C]">{dev.deviceId}</span>
                        {dev.ipAddress && (
                          <span className="font-mono text-[11px] text-[#74817B]">
                            {dev.ipAddress}
                          </span>
                        )}
                      </div>
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() =>
                          void upsertModEspModule({
                            moduleId: dev.pairingCode,
                            name: dev.deviceId,
                            boardType: 'ESP32',
                            enabled: true,
                            systemId: dev.pairedSystemId ?? blocks[0]?.systemId,
                            ipAddress: dev.ipAddress,
                            macAddress: dev.macAddress,
                            pinAssignments: dev.pinAssignments,
                          })
                        }
                      >
                        <Plus className="h-3.5 w-3.5" />
                        Manage in Mod
                      </Button>
                    </div>
                  ))}
              </div>
            )}
          </section>
        </div>
      )}

      {/* Tab 4: GPIO Pin Mapping */}
      {activeTab === 'pins' && (
        <section className="rounded-lg border border-[#D4E2CF] bg-white p-4 space-y-3.5">
          <div className="gsv-section-head -mx-4 -mt-4 flex flex-wrap items-center justify-between gap-2 rounded-t-[7px] px-4 py-3">
            <div className="flex items-center gap-2">
              <Wrench className="h-4 w-4 text-[#2D6E15]" />
              <h2 className="gsv-heading">GPIO Pin Assignments (App &amp; ESP Sync)</h2>
            </div>

            <div className="flex items-center gap-2">
              <Select
                size="sm"
                aria-label="Select ESP Module"
                value={activePinDeviceCode}
                onChange={(e) => {
                  setSelectedPinDeviceCode(e.target.value);
                  setPinEditState(null);
                }}
              >
                {availableModuleCodes.length === 0 ? (
                  <option value="">No ESP Module Registered</option>
                ) : (
                  availableModuleCodes.map((code) => (
                    <option key={code} value={code}>
                      {code}
                    </option>
                  ))
                )}
              </Select>
            </div>
          </div>

          {!activePinDeviceCode ? (
            <div className="rounded-lg border border-dashed border-[#C8DFBD] bg-[#FAFBF9] p-6 text-center text-xs text-[#74817B]">
              Register or link an ESP Module in the <strong className="text-[#1E2B30]">ESP Modules</strong>{' '}
              tab first to configure GPIO pin assignments.
            </div>
          ) : (
            <>
              <div className="space-y-2">
                {pinDraft.map((row, idx) => (
                  <div
                    key={idx}
                    className="grid grid-cols-1 gap-2 rounded-lg border border-[#DCE5DA] bg-[#FAFBF9] p-2.5 sm:grid-cols-12 sm:items-center"
                  >
                    <div className="sm:col-span-3">
                      <Select
                        size="sm"
                        wrapperClassName="w-full"
                        aria-label="GPIO Pin"
                        value={GPIO_PINS.includes(row.pin) ? row.pin : GPIO_PINS[0]}
                        onChange={(e) =>
                          updatePinDraft((prev) =>
                            prev.map((item, i) =>
                              i === idx ? { ...item, pin: e.target.value } : item
                            )
                          )
                        }
                      >
                        {GPIO_PINS.map((pin) => (
                          <option key={pin} value={pin}>
                            {pin}
                          </option>
                        ))}
                      </Select>
                    </div>

                    <div className="sm:col-span-4">
                      <Select
                        size="sm"
                        wrapperClassName="w-full"
                        aria-label="Pin Function"
                        value={row.role}
                        onChange={(e) =>
                          updatePinDraft((prev) =>
                            prev.map((item, i) =>
                              i === idx ? { ...item, role: e.target.value } : item
                            )
                          )
                        }
                      >
                        {PIN_ROLES.map((r) => (
                          <option key={r.value} value={r.value}>
                            {r.label}
                          </option>
                        ))}
                      </Select>
                    </div>

                    <div className="flex items-center gap-3 sm:col-span-4 text-xs text-[#26343A]">
                      <label className="flex cursor-pointer items-center gap-1.5">
                        <input
                          type="checkbox"
                          checked={row.enabled ?? true}
                          onChange={(e) =>
                            updatePinDraft((prev) =>
                              prev.map((item, i) =>
                                i === idx ? { ...item, enabled: e.target.checked } : item
                              )
                            )
                          }
                          className="accent-[#4E9B2A]"
                        />
                        Active
                      </label>
                      <label className="flex cursor-pointer items-center gap-1.5">
                        <input
                          type="checkbox"
                          checked={row.activeLow ?? false}
                          onChange={(e) =>
                            updatePinDraft((prev) =>
                              prev.map((item, i) =>
                                i === idx ? { ...item, activeLow: e.target.checked } : item
                              )
                            )
                          }
                          className="accent-[#D1602D]"
                        />
                        Active-Low
                      </label>
                    </div>

                    <div className="flex justify-end sm:col-span-1">
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => updatePinDraft((prev) => prev.filter((_, i) => i !== idx))}
                        title="Remove pin"
                      >
                        <Trash2 className="h-3.5 w-3.5 text-[#C82820]" />
                      </Button>
                    </div>
                  </div>
                ))}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#EEF2EE] pt-3">
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() =>
                    updatePinDraft((prev) => [
                      ...prev,
                      {
                        pin: 'GPIO12 (D6)',
                        role: 'VALVE_101_SUCTION',
                        enabled: true,
                        activeLow: false,
                      },
                    ])
                  }
                >
                  <Plus className="h-3.5 w-3.5" />
                  Add Pin Row
                </Button>

                <Button
                  size="sm"
                  variant="primary"
                  disabled={savingPins}
                  onClick={() => void handleSavePins()}
                >
                  <Save className="h-3.5 w-3.5" />
                  {savingPins ? 'Pushing to Device…' : 'Save & Push Pin Map'}
                </Button>
              </div>
            </>
          )}
        </section>
      )}
    </div>
  );
};
