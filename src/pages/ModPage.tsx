import React, { useEffect, useLayoutEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  CloudDownload,
  Cpu,
  Droplets,
  Eye,
  EyeOff,
  Globe,
  LayoutGrid,
  Lock,
  Monitor,
  Plus,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Sliders,
  ToggleLeft,
  ToggleRight,
  Trash2,
  Unlock,
  WifiOff,
  Wrench,
} from 'lucide-react';
import { useApp } from '../app/AppContext';
import { getApiBaseUrl, setApiBaseUrlOverride } from '../services/apiClient';
import { Badge } from '../components/ui/Badge';
import { Button } from '../components/ui/Button';
import { PageHeader } from '../components/ui/PageHeader';
import { Select } from '../components/ui/Select';
import { EspPlcIoAssignmentPanel } from '../components/workspace/EspPlcIoAssignmentPanel';
import { OtaFirmwarePanel } from '../components/workspace/OtaFirmwarePanel';
import { ServiceControllerPanel } from '../components/workspace/ServiceControllerPanel';
import type {
  AppSectionKey,
  CustomTankFlowKind,
  ModEspModuleSettings,
  ModHiddenOptions,
  TankFlowPlacement,
  ValveState,
} from '../types/domain';
import { getFrontendBoardProfile } from '../utils/boardPins';
import { getSystemTankPlacementChoices } from '../utils/tankPlacements';

type ModTab = 'console' | 'sections' | 'options' | 'tankValves' | 'esp' | 'pins' | 'ota' | 'integrations';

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
    upsertModTankValve,
    removeModTankValve,
    runModServiceAction,
    setCustomValveState,
    discoveredEsps,
    scadaSystems,
    backendStatus,
    hardwareConnected,
    pushToast,
  } = useApp();

  const blocks = Object.values(scadaSystems);

  // Admin unlock form state — always requires fresh authentication each time Service Personnel mounts
  const [unlockedThisVisit, setUnlockedThisVisit] = useState(false);
  const [adminUserId, setAdminUserId] = useState('');
  const [adminPassword, setAdminPassword] = useState('');
  const [showPass, setShowPass] = useState(false);
  const [unlocking, setUnlocking] = useState(false);
  const [unlockError, setUnlockError] = useState('');

  // Unlocked console state
  const [searchParams, setSearchParams] = useSearchParams();
  const requestedTab = searchParams.get('tab');
  const validTabs: ModTab[] = [
    'console',
    'sections',
    'options',
    'tankValves',
    'esp',
    'pins',
    'ota',
    'integrations',
  ];
  const activeTab: ModTab =
    requestedTab && validTabs.includes(requestedTab as ModTab)
      ? (requestedTab as ModTab)
      : 'console';
  const setActiveTab = (next: ModTab) => {
    setSearchParams({ tab: next }, { replace: true });
  };
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [serverUrl, setServerUrl] = useState(() => getApiBaseUrl());

  // Add/Edit ESP Module draft
  const [modModuleId, setModModuleId] = useState('');
  const [modName, setModName] = useState('');
  const [modBoardType, setModBoardType] = useState<ModEspModuleSettings['boardType']>('ESP32');
  const [modSystemId, setModSystemId] = useState(blocks[0]?.systemId ?? '');
  const [modIpAddress, setModIpAddress] = useState('');
  const [modMacAddress, setModMacAddress] = useState('');
  const [modEnabled, setModEnabled] = useState(true);
  const [savingModule, setSavingModule] = useState(false);

  // Add Tank Valve / Flow draft
  const [valveSystemId, setValveSystemId] = useState(blocks[0]?.systemId ?? '');
  const [valveKind, setValveKind] = useState<CustomTankFlowKind>('VALVE_AND_FLOW');
  const [valvePlacement, setValvePlacement] = useState<TankFlowPlacement>('SOURCE_INLET');
  const [valveTag, setValveTag] = useState('');
  const [valveLabel, setValveLabel] = useState('');
  const [valveFlowRate, setValveFlowRate] = useState('15');
  const [valveState, setValveStateDraft] = useState<ValveState>('OPEN');
  const [valvePin, setValvePin] = useState('');
  const [savingTankValve, setSavingTankValve] = useState(false);

  const activeValveSystem = blocks.find((b) => b.systemId === valveSystemId) ?? blocks[0];
  const activeValveSystemId = activeValveSystem?.systemId ?? '';
  const valvePlacementOptions = getSystemTankPlacementChoices(activeValveSystem);

  const [selectedPinDeviceCode, setSelectedPinDeviceCode] = useState<string>('');

  const isConsoleUnlocked = modUnlocked && unlockedThisVisit;

  useEffect(() => {
    if (!isConsoleUnlocked) return;
    void loadModState().catch((err) => {
      pushToast({
        title: 'Unable to Load Mod State',
        description: err instanceof Error ? err.message : 'Please unlock Mod with Admin credentials.',
        variant: 'error',
      });
    });
  }, [isConsoleUnlocked, loadModState, pushToast]);

  // Ensure Service Personnel locks synchronously on entry/leave (even across rapid route switches)
  useLayoutEffect(() => {
    lockMod(true);
    return () => {
      lockMod(true);
    };
  }, [lockMod]);

  const runModAction = async (busy: string, fn: () => Promise<unknown>) => {
    setBusyKey(busy);
    try {
      await fn();
    } catch (err) {
      pushToast({
        title: 'Mod Action Failed',
        description: err instanceof Error ? err.message : 'Could not update Mod settings.',
        variant: 'error',
      });
    } finally {
      setBusyKey(null);
    }
  };

  const handleUnlockSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setUnlockError('');
    setUnlocking(true);
    try {
      await unlockMod(adminUserId, adminPassword);
      setUnlockedThisVisit(true);
      setAdminUserId('');
      setAdminPassword('');
    } catch (err) {
      setUnlockError(
        err instanceof Error ? err.message : 'Only an Admin User ID and password can unlock Mod.'
      );
    } finally {
      setUnlocking(false);
    }
  };

  const handleToggleSection = (key: AppSectionKey) =>
    runModAction(`sec:${key}`, () =>
      updateModConfig({
        disabledSections: {
          [key]: !modConfig.disabledSections[key],
        } as Record<AppSectionKey, boolean>,
      })
    );

  const handleToggleOption = (key: keyof ModHiddenOptions) =>
    runModAction(`opt:${key}`, () =>
      updateModConfig({
        hiddenOptions: {
          [key]: !modConfig.hiddenOptions[key],
        } as Partial<ModHiddenOptions>,
      })
    );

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
    } catch (err) {
      pushToast({
        title: 'Save ESP Module Failed',
        description: err instanceof Error ? err.message : 'Could not save module.',
        variant: 'error',
      });
    } finally {
      setSavingModule(false);
    }
  };

  const handleToggleModuleEnabled = (mod: ModEspModuleSettings) =>
    runModAction(`mod:${mod.moduleId}`, () =>
      upsertModEspModule({
        moduleId: mod.moduleId,
        name: mod.name,
        boardType: mod.boardType,
        enabled: !mod.enabled,
        systemId: mod.systemId,
        ipAddress: mod.ipAddress,
        macAddress: mod.macAddress,
        features: mod.features,
      })
    );

  const handleToggleModuleFeature = (
    mod: ModEspModuleSettings,
    feat: keyof ModEspModuleSettings['features']
  ) =>
    runModAction(`feat:${mod.moduleId}:${feat}`, () =>
      upsertModEspModule({
        moduleId: mod.moduleId,
        name: mod.name,
        boardType: mod.boardType,
        enabled: mod.enabled,
        systemId: mod.systemId,
        features: {
          ...mod.features,
          [feat]: !mod.features[feat],
        },
      })
    );

  const handleAddTankValve = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeValveSystemId || !valveLabel.trim()) return;
    setSavingTankValve(true);
    try {
      await upsertModTankValve(activeValveSystemId, {
        tag: valveTag.trim() || undefined,
        label: valveLabel.trim(),
        kind: valveKind,
        placement: valvePlacement,
        state: valveState,
        flowRateLpm: Number(valveFlowRate) || 0,
        pin: valvePin || undefined,
      });
      setValveTag('');
      setValveLabel('');
      setValvePin('');
    } catch (err) {
      pushToast({
        title: 'Add Valve / Flow Failed',
        description: err instanceof Error ? err.message : 'Could not add tank valve or flow line.',
        variant: 'error',
      });
    } finally {
      setSavingTankValve(false);
    }
  };

  if (!isConsoleUnlocked) {
    return (
      <div className="space-y-4">
        <PageHeader
          eyebrow="Admin Restricted"
          title="Technician Settings"
          subtitle="Protected mode switching, flow diagnostics, 16×2 LCD display, service monitor, ESP modules, and pin mapping."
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
              to unlock mode switching, flow menu, 16×2 LCD display mirror, service monitor, section toggles, ESP modules, and pin assignments.
            </p>

            <div>
              <label htmlFor="mod-admin-userid" className="block text-xs font-semibold text-[#26343A]">
                Admin User ID
              </label>
              <input
                id="mod-admin-userid"
                type="text"
                required
                autoComplete="off"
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
                  autoComplete="new-password"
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
              {unlocking ? 'Verifying Admin…' : 'Unlock Service Personnel'}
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
        title="Technician Settings"
        subtitle="Mode switching, flow diagnostics, LCD display mirror, service monitor, section locks, ESP modules, and pin mapping."
        right={
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone="green" dot>
              Unlocked
            </Badge>
            <Button
              size="sm"
              variant="secondary"
              onClick={() => {
                setUnlockedThisVisit(false);
                lockMod();
              }}
            >
              <Lock className="h-3.5 w-3.5 text-[#D1602D]" />
              Lock Console
            </Button>
          </div>
        }
      />

      {/* Mod Navigation Tabs */}
      <div className="grid grid-cols-2 gap-1.5 rounded-lg border border-[#D4E2CF] bg-white p-1.5 sm:grid-cols-4 lg:grid-cols-8">
        {(
          [
            { id: 'console', label: 'Main Menu & Monitor', icon: Monitor },
            { id: 'sections', label: 'Disable Sections', icon: LayoutGrid },
            { id: 'options', label: 'Hide Options', icon: Sliders },
            { id: 'tankValves', label: 'Valves & Flow', icon: Droplets },
            { id: 'esp', label: 'ESP Modules', icon: Cpu },
            { id: 'pins', label: 'GPIO Pin Mapping', icon: Wrench },
            { id: 'ota', label: 'Firmware OTA', icon: CloudDownload },
            { id: 'integrations', label: 'Integrations', icon: Globe },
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

      {/* Tab 0: Mode Switching, Flow Menu, LCD Display & Service Monitor */}
      {activeTab === 'console' && (
        <ServiceControllerPanel
          blocks={blocks}
          onRunAction={async (systemId, input) => {
            await runModServiceAction(systemId, input);
          }}
        />
      )}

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
                    variant={hidden ? 'warning' : 'secondary'}
                    disabled={busyKey === `opt:${opt.key}`}
                    onClick={() => void handleToggleOption(opt.key)}
                    title={hidden ? 'Click to show option again' : 'Click to hide option'}
                  >
                    {hidden ? 'Hidden' : 'Hide'}
                  </Button>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Tab 3: Tank Valves & Flow Lines */}
      {activeTab === 'tankValves' && (
        <div className="space-y-3.5">
          <section className="rounded-lg border border-[#D4E2CF] bg-white p-4">
            <div className="gsv-section-head -mx-4 -mt-4 mb-3.5 flex items-center justify-between rounded-t-[7px] px-4 py-3">
              <div className="flex items-center gap-2">
                <Droplets className="h-4 w-4 text-[#2D6E15]" />
                <h2 className="gsv-heading">Add Tank Valve / Flow Line</h2>
              </div>
              <Badge tone="neutral">Live Schematic Sync</Badge>
            </div>

            {blocks.length === 0 ? (
              <div className="rounded-lg border border-dashed border-[#C8DFBD] bg-[#FAFBF9] p-6 text-center text-xs text-[#74817B]">
                Create a Block first in Live Operations before adding valves or flow lines to a tank.
              </div>
            ) : (
              <form
                onSubmit={(e) => void handleAddTankValve(e)}
                className="grid grid-cols-1 gap-2.5 sm:grid-cols-6"
              >
                <div className="sm:col-span-2">
                  <label className="block text-[10.5px] font-medium text-[#55625C]">
                    Block / Tank System
                  </label>
                  <Select
                    size="sm"
                    wrapperClassName="mt-1 w-full"
                    value={activeValveSystemId}
                    onChange={(e) => setValveSystemId(e.target.value)}
                  >
                    {blocks.map((b) => (
                      <option key={b.systemId} value={b.systemId}>
                        {b.blockCode} · {b.sourceTank.tag} / {b.destinationTank.tag}
                      </option>
                    ))}
                  </Select>
                </div>

                <div className="sm:col-span-2">
                  <label className="block text-[10.5px] font-medium text-[#55625C]">
                    Tank Placement
                  </label>
                  <Select
                    size="sm"
                    wrapperClassName="mt-1 w-full"
                    value={valvePlacement}
                    onChange={(e) => setValvePlacement(e.target.value as TankFlowPlacement)}
                  >
                    {valvePlacementOptions.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </Select>
                </div>

                <div className="sm:col-span-2">
                  <label className="block text-[10.5px] font-medium text-[#55625C]">
                    Element Type
                  </label>
                  <Select
                    size="sm"
                    wrapperClassName="mt-1 w-full"
                    value={valveKind}
                    onChange={(e) => setValveKind(e.target.value as CustomTankFlowKind)}
                  >
                    <option value="VALVE_AND_FLOW">Motorized Valve + Flow Line</option>
                    <option value="VALVE">Control Valve Only</option>
                    <option value="FLOW_LINE">Flow Pipe / Sensor Line</option>
                  </Select>
                </div>

                <div className="sm:col-span-2">
                  <label className="block text-[10.5px] font-medium text-[#55625C]">
                    Label / Name *
                  </label>
                  <input
                    type="text"
                    required
                    value={valveLabel}
                    onChange={(e) => setValveLabel(e.target.value)}
                    placeholder="e.g. Borewell Fill or Flush Drain"
                    className="mt-1 h-8 w-full rounded border border-[#DCE3DD] bg-[#FAFBF9] px-2.5 text-xs text-[#26343A] focus:border-[#4E9B2A] focus:outline-none"
                  />
                </div>

                <div className="sm:col-span-1">
                  <label className="block text-[10.5px] font-medium text-[#55625C]">
                    Tag (Optional)
                  </label>
                  <input
                    type="text"
                    value={valveTag}
                    onChange={(e) => setValveTag(e.target.value)}
                    placeholder="Auto (VLV-104)"
                    className="mt-1 h-8 w-full rounded border border-[#DCE3DD] bg-[#FAFBF9] px-2.5 font-mono text-xs text-[#26343A] focus:border-[#4E9B2A] focus:outline-none"
                  />
                </div>

                <div className="sm:col-span-1">
                  <label className="block text-[10.5px] font-medium text-[#55625C]">
                    Flow (L/m)
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={500}
                    step={0.5}
                    value={valveFlowRate}
                    onChange={(e) => setValveFlowRate(e.target.value)}
                    className="mt-1 h-8 w-full rounded border border-[#DCE3DD] bg-[#FAFBF9] px-2.5 font-mono text-xs text-[#26343A] focus:border-[#4E9B2A] focus:outline-none"
                  />
                </div>

                <div className="sm:col-span-1">
                  <label className="block text-[10.5px] font-medium text-[#55625C]">
                    Initial State
                  </label>
                  <Select
                    size="sm"
                    wrapperClassName="mt-1 w-full"
                    value={valveState}
                    onChange={(e) => setValveStateDraft(e.target.value as ValveState)}
                  >
                    <option value="OPEN">OPEN</option>
                    <option value="BLOCKED">CLOSED</option>
                  </Select>
                </div>

                <div className="flex items-end gap-2 sm:col-span-1">
                  <div className="flex-1 min-w-0">
                    <label className="block text-[10.5px] font-medium text-[#55625C]">
                      GPIO Pin
                    </label>
                    <Select
                      size="sm"
                      wrapperClassName="mt-1 w-full"
                      value={valvePin}
                      onChange={(e) => setValvePin(e.target.value)}
                    >
                      <option value="">None</option>
                      {getFrontendBoardProfile(
                        Object.values(modConfig.espModules).find(
                          (m) => m.systemId === activeValveSystemId
                        )?.boardType
                      )
                        .pins.filter((p) => !p.isReserved && p.supportsOutput)
                        .map((p) => (
                          <option key={p.canonicalPin} value={p.pin}>
                            {p.pin}
                          </option>
                        ))}
                    </Select>
                  </div>
                </div>

                <div className="sm:col-span-6 flex justify-end pt-1">
                  <Button type="submit" size="sm" variant="primary" disabled={savingTankValve}>
                    <Plus className="h-3.5 w-3.5" />
                    {savingTankValve ? 'Adding…' : 'Add Valve / Flow to Tank'}
                  </Button>
                </div>
              </form>
            )}
          </section>

          <section className="rounded-lg border border-[#D4E2CF] bg-white p-4">
            <div className="gsv-section-head -mx-4 -mt-4 mb-3.5 flex items-center justify-between rounded-t-[7px] px-4 py-3">
              <div className="flex items-center gap-2">
                <ShieldCheck className="h-4 w-4 text-[#2D6E15]" />
                <h2 className="gsv-heading">
                  Added Tank Valves &amp; Flow Lines (
                  {blocks.reduce((sum, b) => sum + (b.customValves?.length ?? 0), 0)})
                </h2>
              </div>
              <span className="text-[11px] text-[#55625C]">
                Displayed directly on the tank SCADA schematic in Live Operations
              </span>
            </div>

            {blocks.every((b) => (b.customValves?.length ?? 0) === 0) ? (
              <div className="rounded-lg border border-dashed border-[#C8DFBD] bg-[#FAFBF9] p-6 text-center text-xs text-[#74817B]">
                No custom valves or flow lines added yet. Use the form above to add valves/flow onto any tank.
              </div>
            ) : (
              <div className="space-y-2.5">
                {blocks.flatMap((blk) =>
                  (blk.customValves ?? []).map((item) => {
                    const isOpen = item.state === 'OPEN';
                    const placementLabel =
                      getSystemTankPlacementChoices(blk).find((p) => p.value === item.placement)?.label ??
                      item.placement;
                    const kindLabel =
                      item.kind === 'FLOW_LINE'
                        ? 'Flow Line'
                        : item.kind === 'VALVE'
                          ? 'Valve'
                          : 'Valve + Flow';
                    return (
                      <div
                        key={item.id}
                        className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[#DCE5DA] bg-[#FAFBF9] p-3 text-xs"
                      >
                        <div className="flex flex-wrap items-center gap-2">
                          <Badge tone="neutral">{blk.blockCode}</Badge>
                          <span className="rounded border border-[#DCE3DD] bg-white px-2 py-0.5 font-mono font-bold text-[#1E2B30]">
                            {item.tag}
                          </span>
                          <span className="font-semibold text-[#1E2B30]">{item.label}</span>
                          <Badge tone="neutral">{kindLabel}</Badge>
                          <span className="text-[11px] text-[#55625C]">{placementLabel}</span>
                          <Badge tone={isOpen ? 'green' : 'red'} dot>
                            {isOpen ? 'OPEN' : 'CLOSED'}
                          </Badge>
                          <span className="font-mono text-[11px] text-[#2D6E15]">
                            {isOpen ? `${item.flowRateLpm.toFixed(1)} L/m` : '0.0 L/m'}
                          </span>
                          {item.pin && (
                            <span className="rounded bg-[#EAF4E4] px-1.5 py-0.5 font-mono text-[10px] text-[#2D6E15]">
                              {item.pin}
                            </span>
                          )}
                        </div>

                        <div className="flex items-center gap-1.5">
                          <Button
                            size="sm"
                            variant={isOpen ? 'warning' : 'primary'}
                            onClick={() =>
                              setCustomValveState(
                                blk.systemId,
                                item.id,
                                isOpen ? 'BLOCKED' : 'OPEN'
                              )
                            }
                          >
                            {isOpen ? (
                              <>
                                <ToggleRight className="h-3.5 w-3.5" />
                                Close
                              </>
                            ) : (
                              <>
                                <ToggleLeft className="h-3.5 w-3.5" />
                                Open
                              </>
                            )}
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            disabled={busyKey === `delv:${item.id}`}
                            onClick={() =>
                              void runModAction(`delv:${item.id}`, () =>
                                removeModTankValve(blk.systemId, item.id)
                              )
                            }
                            title="Remove from tank"
                          >
                            <Trash2 className="h-3.5 w-3.5 text-[#C82820]" />
                          </Button>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            )}
          </section>
        </div>
      )}

      {/* Tab 4: ESP Modules */}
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
                  <option value="ARDUINO_UNO">Arduino UNO</option>
                  <option value="ARDUINO_MEGA">Arduino Mega</option>
                  <option value="ARDUINO_NANO">Arduino Nano</option>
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
                            disabled={busyKey === `cmd:${mod.moduleId}:SYNC_CONFIG`}
                            onClick={() =>
                              void runModAction(`cmd:${mod.moduleId}:SYNC_CONFIG`, () =>
                                sendModDeviceCommand(mod.moduleId, 'SYNC_CONFIG', mod.ipAddress)
                              )
                            }
                          >
                            <RefreshCw className="h-3.5 w-3.5" />
                            Sync
                          </Button>
                          <Button
                            size="sm"
                            variant="secondary"
                            disabled={busyKey === `cmd:${mod.moduleId}:REBOOT`}
                            onClick={() =>
                              void runModAction(`cmd:${mod.moduleId}:REBOOT`, () =>
                                sendModDeviceCommand(mod.moduleId, 'REBOOT', mod.ipAddress)
                              )
                            }
                          >
                            <RotateCcw className="h-3.5 w-3.5" />
                            Reboot
                          </Button>
                          <Button
                            size="sm"
                            variant="warning"
                            disabled={busyKey === `cmd:${mod.moduleId}:FORGET_WIFI`}
                            title="Forget saved Wi-Fi router details and restart ESP in AP setup mode"
                            onClick={() => {
                              if (
                                window.confirm(
                                  `Forget saved Wi-Fi router on ${mod.moduleId} (${mod.name}) and restart it into KVIP-VARMAN setup AP mode?`
                                )
                              ) {
                                void runModAction(`cmd:${mod.moduleId}:FORGET_WIFI`, () =>
                                  sendModDeviceCommand(mod.moduleId, 'FORGET_WIFI', mod.ipAddress)
                                );
                              }
                            }}
                          >
                            <WifiOff className="h-3.5 w-3.5" />
                            Forget Wi-Fi
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            disabled={busyKey === `del:${mod.moduleId}`}
                            onClick={() =>
                              void runModAction(`del:${mod.moduleId}`, () =>
                                removeModEspModule(mod.moduleId)
                              )
                            }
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
                        disabled={busyKey === `add:${dev.pairingCode}`}
                        onClick={() =>
                          void runModAction(`add:${dev.pairingCode}`, () =>
                            upsertModEspModule({
                              moduleId: dev.pairingCode,
                              name: dev.deviceId,
                              boardType: 'ESP32',
                              enabled: true,
                              systemId: dev.pairedSystemId ?? blocks[0]?.systemId,
                              ipAddress: dev.ipAddress,
                              macAddress: dev.macAddress,
                              pinAssignments: dev.pinAssignments,
                            })
                          )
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

      {/* Tab 4: ESP PLC I/O Assignment */}
      {activeTab === 'pins' && (
        <EspPlcIoAssignmentPanel
          discoveredEsps={discoveredEsps}
          espModules={modConfig.espModules}
          scadaSystems={scadaSystems}
          backendStatus={backendStatus}
          selectedDeviceCode={selectedPinDeviceCode}
          onSelectDeviceCode={setSelectedPinDeviceCode}
          onSaveDevicePins={async (pairingCode, pins) => {
            await updateModDevicePins(pairingCode, pins);
          }}
          onNavigateToEspTab={() => setActiveTab('esp')}
        />
      )}

      {/* Tab 6: GitHub & Remote OTA Firmware */}
      {activeTab === 'ota' && (
        <OtaFirmwarePanel
          discoveredEsps={discoveredEsps}
          espModules={modConfig.espModules}
          backendStatus={backendStatus}
          onToast={pushToast}
        />
      )}

      {/* Tab 7: Backend, Cloud & Hardware Integrations */}
      {activeTab === 'integrations' && (
        <section className="rounded-lg border border-[#D4E2CF] bg-white p-4 space-y-3.5">
          <div className="gsv-section-head -mx-4 -mt-4 mb-3 flex items-center justify-between rounded-t-[7px] px-4 py-3">
            <div className="flex items-center gap-2">
              <Globe className="h-4 w-4 text-[#2D6E15]" />
              <h2 className="gsv-heading">
                Software Backend, Mobile Endpoint &amp; Hardware Bridge
              </h2>
            </div>
            <Badge tone={backendStatus === 'connected' ? 'green' : 'red'} dot>
              {backendStatus === 'connected' ? 'Connected' : 'Offline'}
            </Badge>
          </div>

          <p className="text-xs text-[#74817B]">
            Point standalone desktop or mobile builds to your cloud API (
            <span className="font-mono">https://...</span>) or local Wi-Fi server (
            <span className="font-mono">http://192.168.x.x:4000</span>) instead of localhost.
          </p>

          <div className="space-y-2.5 rounded-md border border-[#DCE5DA] bg-[#FAFBF9] p-3.5">
            <label className="flex items-center gap-1.5 text-xs font-semibold text-[#26343A]">
              <Globe className="h-3.5 w-3.5 text-[#4E9B2A]" />
              Backend API &amp; WebSocket Server URL
            </label>
            <div className="flex flex-wrap gap-2">
              <input
                type="url"
                value={serverUrl}
                onChange={(e) => setServerUrl(e.target.value)}
                placeholder="http://localhost:4000 or https://api.motorops.in"
                className="h-9 min-w-[240px] flex-1 rounded-md border border-[#DCE3DD] bg-white px-3 font-mono text-xs text-[#26343A] focus:border-[#4E9B2A] focus:outline-none"
              />
              <Button
                type="button"
                size="sm"
                variant="secondary"
                onClick={() => {
                  setApiBaseUrlOverride(serverUrl);
                  pushToast({
                    title: 'Backend Endpoint Updated',
                    description: `Reconnecting REST & WebSocket to ${getApiBaseUrl()}`,
                    variant: 'info',
                  });
                }}
              >
                Apply &amp; Reconnect
              </Button>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                onClick={() => {
                  setApiBaseUrlOverride(null);
                  setServerUrl(getApiBaseUrl());
                  pushToast({
                    title: 'Endpoint Reset',
                    description: 'Restored default localhost backend endpoint.',
                    variant: 'info',
                  });
                }}
              >
                <RotateCcw className="h-3.5 w-3.5" />
                Reset
              </Button>
            </div>
          </div>

          <div className="divide-y divide-[#EEF2EE] rounded-md border border-[#E3E9E4]">
            {[
              {
                name: 'MotorOps Backend API & WebSocket',
                state: backendStatus === 'connected' ? 'Connected' : 'Offline',
                tone: backendStatus === 'connected' ? ('green' as const) : ('red' as const),
              },
              {
                name: 'Field Hardware Telemetry Link',
                state: hardwareConnected ? 'Live Hardware' : 'Awaiting Hardware',
                tone: hardwareConnected ? ('green' as const) : ('orange' as const),
              },
              {
                name: 'Supabase PostgreSQL Sync',
                state: 'Configured via backend/.env',
                tone: 'neutral' as const,
              },
            ].map((intg) => (
              <div key={intg.name} className="flex items-center justify-between px-4 py-3 text-xs">
                <span className="font-medium text-[#26343A]">{intg.name}</span>
                <Badge tone={intg.tone}>{intg.state}</Badge>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
};
