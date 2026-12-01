import React, { useState } from 'react';
import { ChevronDown, Globe, RotateCcw, Save } from 'lucide-react';
import { useApp } from '../app/AppContext';
import { getApiBaseUrl, setApiBaseUrlOverride } from '../services/apiClient';
import { Badge } from '../components/ui/Badge';
import { Button } from '../components/ui/Button';
import { PageHeader } from '../components/ui/PageHeader';

type SettingsSection = 'General' | 'Appearance' | 'Equipment' | 'Notifications' | 'Integrations';

export const SettingsPage: React.FC = () => {
  const { settings, updateSettings, facilities, backendStatus, hardwareConnected, pushToast } =
    useApp();
  const [activeTab, setActiveTab] = useState<SettingsSection>('General');
  const [draft, setDraft] = useState(settings);
  const [serverUrl, setServerUrl] = useState(() => getApiBaseUrl());

  const sections: SettingsSection[] = [
    'General',
    'Appearance',
    'Equipment',
    'Notifications',
    'Integrations',
  ];

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    updateSettings(draft);
  };

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow="Preferences"
        title="Settings"
        subtitle="Workspace defaults, guardrails, and backend endpoint."
        infoTitle="Endpoint & Persistence"
        infoText="General & threshold settings sync to the backend. Use Integrations to point mobile or remote clients to a custom LAN or HTTPS backend URL."
        right={
          <Badge tone={backendStatus === 'connected' ? 'green' : 'neutral'} dot>
            {backendStatus === 'connected' ? 'Synced' : 'Local'}
          </Badge>
        }
      />

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Section Tabs */}
        <aside className="lg:col-span-3">
          <nav className="space-y-1 rounded-lg border border-[#E3E9E4] bg-white p-2">
            {sections.map((section) => (
              <button
                key={section}
                type="button"
                onClick={() => setActiveTab(section)}
                className={`flex w-full items-center justify-between rounded-md px-3 py-2 text-left text-xs font-medium transition-colors ${
                  activeTab === section
                    ? 'bg-[#EAF4E4] text-[#26343A]'
                    : 'text-[#55625C] hover:bg-[#F6F8F6] hover:text-[#26343A]'
                }`}
              >
                {section}
              </button>
            ))}
          </nav>
        </aside>

        {/* Active Settings Form */}
        <form
          onSubmit={handleSave}
          className="rounded-lg border border-[#D4E2CF] bg-white p-5 lg:col-span-9"
        >
          {activeTab === 'General' && (
            <div className="space-y-4">
              <div className="gsv-section-head -mx-5 -mt-5 mb-4 rounded-t-[7px] px-5 py-3">
                <h2 className="gsv-heading">General Workspace</h2>
              </div>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-medium text-[#26343A]">
                    Organization Name
                  </label>
                  <input
                    type="text"
                    value={draft.organizationName}
                    onChange={(e) =>
                      setDraft((d) => ({ ...d, organizationName: e.target.value }))
                    }
                    className="mt-1 h-9 w-full rounded-md border border-[#DCE3DD] bg-[#FAFBF9] px-3 text-xs text-[#26343A] focus:border-[#4E9B2A] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#26343A]">
                    Default Facility
                  </label>
                  <div className="relative mt-1">
                    <select
                      value={draft.defaultFacilityId}
                      onChange={(e) =>
                        setDraft((d) => ({ ...d, defaultFacilityId: e.target.value }))
                      }
                      className="h-9 w-full appearance-none rounded-md border border-[#DCE3DD] bg-white pl-3 pr-8 text-xs text-[#26343A] focus:border-[#4E9B2A] focus:outline-none"
                    >
                      {facilities.length === 0 ? (
                        <option value="">No blocks configured yet</option>
                      ) : (
                        facilities.map((f) => (
                          <option key={f.id} value={f.id}>
                            {f.name}
                          </option>
                        ))
                      )}
                    </select>
                    <ChevronDown className="pointer-events-none absolute right-2.5 top-2.5 h-4 w-4 text-[#74817B]" />
                  </div>
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#26343A]">
                    Telemetry Refresh Interval (seconds)
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={15}
                    value={draft.telemetryIntervalSec}
                    onChange={(e) =>
                      setDraft((d) => ({
                        ...d,
                        telemetryIntervalSec: Math.max(1, Number(e.target.value) || 2),
                      }))
                    }
                    className="mt-1 h-9 w-full rounded-md border border-[#DCE3DD] bg-[#FAFBF9] px-3 font-mono text-xs text-[#26343A] focus:border-[#4E9B2A] focus:outline-none"
                  />
                </div>
              </div>
            </div>
          )}

          {activeTab === 'Appearance' && (
            <div className="space-y-4">
              <div className="gsv-section-head -mx-5 -mt-5 mb-4 rounded-t-[7px] px-5 py-3">
                <h2 className="gsv-heading">Appearance &amp; Motion</h2>
              </div>
              <p className="text-xs text-[#74817B]">
                MotorOps enforces the Electrical Enterprises light theme across all operational
                views for daylight industrial readability.
              </p>
              <label className="flex items-start gap-3 rounded-md border border-[#E3E9E4] bg-[#FAFBF9] p-3">
                <input
                  type="checkbox"
                  checked={draft.reducedMotionOverride}
                  onChange={(e) =>
                    setDraft((d) => ({ ...d, reducedMotionOverride: e.target.checked }))
                  }
                  className="mt-0.5 accent-[#4E9B2A]"
                />
                <div>
                  <p className="text-xs font-medium text-[#26343A]">
                    Reduce Interface &amp; Flow Particle Motion
                  </p>
                  <p className="text-[11px] text-[#74817B]">
                    Disables page transitions, impeller rotation, wave drift, and animated pipe
                    particles.
                  </p>
                </div>
              </label>

              <label className="flex items-start gap-3 rounded-md border border-[#E3E9E4] bg-[#FAFBF9] p-3">
                <input
                  type="checkbox"
                  checked={draft.compactTables}
                  onChange={(e) =>
                    setDraft((d) => ({ ...d, compactTables: e.target.checked }))
                  }
                  className="mt-0.5 accent-[#4E9B2A]"
                />
                <div>
                  <p className="text-xs font-medium text-[#26343A]">Compact Inventory Density</p>
                  <p className="text-[11px] text-[#74817B]">
                    Tightens row padding on Equipment and Alerts tables.
                  </p>
                </div>
              </label>
            </div>
          )}

          {activeTab === 'Equipment' && (
            <div className="space-y-4">
              <div className="gsv-section-head -mx-5 -mt-5 mb-4 rounded-t-[7px] px-5 py-3">
                <h2 className="gsv-heading">
                  Equipment &amp; Interlock Guardrails
                </h2>
              </div>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-medium text-[#26343A]">
                    Low Tank Level Marker (%)
                  </label>
                  <input
                    type="number"
                    min={5}
                    max={45}
                    value={draft.tankLowWarningPct}
                    onChange={(e) =>
                      setDraft((d) => ({ ...d, tankLowWarningPct: Number(e.target.value) || 20 }))
                    }
                    className="mt-1 h-9 w-full rounded-md border border-[#DCE3DD] bg-[#FAFBF9] px-3 font-mono text-xs text-[#26343A] focus:border-[#4E9B2A] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#26343A]">
                    High Tank Level Marker (%)
                  </label>
                  <input
                    type="number"
                    min={55}
                    max={98}
                    value={draft.tankHighWarningPct}
                    onChange={(e) =>
                      setDraft((d) => ({
                        ...d,
                        tankHighWarningPct: Number(e.target.value) || 90,
                      }))
                    }
                    className="mt-1 h-9 w-full rounded-md border border-[#DCE3DD] bg-[#FAFBF9] px-3 font-mono text-xs text-[#26343A] focus:border-[#4E9B2A] focus:outline-none"
                  />
                </div>
              </div>

              <label className="flex items-start gap-3 rounded-md border border-[#E3E9E4] bg-[#FAFBF9] p-3">
                <input
                  type="checkbox"
                  checked={draft.confirmValveToggle}
                  onChange={(e) =>
                    setDraft((d) => ({ ...d, confirmValveToggle: e.target.checked }))
                  }
                  className="mt-0.5 accent-[#4E9B2A]"
                />
                <div>
                  <p className="text-xs font-medium text-[#26343A]">
                    Require Confirmation Before Valve State Change
                  </p>
                  <p className="text-[11px] text-[#74817B]">
                    Recommended safety prompt before opening or blocking VLV-101.
                  </p>
                </div>
              </label>
            </div>
          )}

          {activeTab === 'Notifications' && (
            <div className="space-y-3">
              <div className="gsv-section-head -mx-5 -mt-5 mb-4 rounded-t-[7px] px-5 py-3">
                <h2 className="gsv-heading">Notification Preferences</h2>
              </div>
              {[
                {
                  key: 'notifyCriticalAlarms' as const,
                  title: 'Critical Alarm Banner & Toast',
                  desc: 'Surface critical simulated alerts immediately inside the workspace.',
                },
                {
                  key: 'notifyModeChanges' as const,
                  title: 'Operating Mode Switches',
                  desc: 'Log and notify when systems change between AUTO and MANUAL.',
                },
                {
                  key: 'notifyOfflineControllers' as const,
                  title: 'Controller Heartbeat Timeout',
                  desc: 'Notify when an ESP32 telemetry node enters Offline state.',
                },
              ].map((item) => (
                <label
                  key={item.key}
                  className="flex items-start gap-3 rounded-md border border-[#E3E9E4] bg-[#FAFBF9] p-3"
                >
                  <input
                    type="checkbox"
                    checked={draft[item.key]}
                    onChange={(e) =>
                      setDraft((d) => ({ ...d, [item.key]: e.target.checked }))
                    }
                    className="mt-0.5 accent-[#4E9B2A]"
                  />
                  <div>
                    <p className="text-xs font-medium text-[#26343A]">{item.title}</p>
                    <p className="text-[11px] text-[#74817B]">{item.desc}</p>
                  </div>
                </label>
              ))}
            </div>
          )}

          {activeTab === 'Integrations' && (
            <div className="space-y-4">
              <div className="gsv-section-head -mx-5 -mt-5 mb-4 rounded-t-[7px] px-5 py-3">
                <h2 className="gsv-heading">
                  Software Backend, Mobile Endpoint &amp; Hardware Bridge
                </h2>
              </div>
              <p className="text-xs text-[#74817B]">
                In standalone desktop downloads or iOS/Android mobile builds, point this URL to your
                cloud API (<span className="font-mono">https://...</span>) or local Wi-Fi server
                (<span className="font-mono">http://192.168.x.x:4000</span>) instead of localhost.
              </p>

              <div className="rounded-md border border-[#DCE5DA] bg-[#FAFBF9] p-3.5 space-y-2.5">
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
                    state: hardwareConnected ? 'Live Hardware' : 'Awaiting Hardware (Simulated)',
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
            </div>
          )}

          <div className="mt-6 flex items-center justify-end border-t border-[#EEF2EE] pt-4">
            <Button type="submit" variant="primary">
              <Save className="h-3.5 w-3.5" />
              Save Prototype Settings
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
};
