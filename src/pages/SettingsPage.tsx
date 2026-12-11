import React, { useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  Bell,
  Camera,
  Droplets,
  LayoutGrid,
  Palette,
  Save,
  Sliders,
  Trash2,
  User,
  Wrench,
} from 'lucide-react';
import { useApp } from '../app/AppContext';
import { Badge } from '../components/ui/Badge';
import { Button } from '../components/ui/Button';
import { PageHeader } from '../components/ui/PageHeader';
import { Select } from '../components/ui/Select';
import { SettingsAdminPanels } from '../components/workspace/SettingsAdminPanels';

type SettingsSection =
  | 'Profile'
  | 'General'
  | 'Appearance'
  | 'Equipment'
  | 'Sections'
  | 'Options'
  | 'Valves'
  | 'Notifications';

/** Downscale & center-crop an image file into a compact square JPEG data URL for fast storage. */
async function compressAvatarFile(file: File): Promise<string> {
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Could not load selected image.'));
      el.src = objectUrl;
    });
    const size = 256;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Image processing is not supported in this browser.');

    const srcMin = Math.min(img.width, img.height);
    const sx = (img.width - srcMin) / 2;
    const sy = (img.height - srcMin) / 2;
    ctx.drawImage(img, sx, sy, srcMin, srcMin, 0, 0, size, size);
    return canvas.toDataURL('image/jpeg', 0.86);
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export const SettingsPage: React.FC = () => {
  const {
    currentUser,
    userTier,
    updateUserProfile,
    settings,
    updateSettings,
    facilities,
    backendStatus,
  } = useApp();

  const [searchParams, setSearchParams] = useSearchParams();
  const tabMeta: Array<{
    id: SettingsSection;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
    adminOnly?: boolean;
  }> = [
    { id: 'Profile', label: 'Profile', icon: User },
    { id: 'General', label: 'General', icon: Sliders },
    { id: 'Appearance', label: 'Appearance', icon: Palette },
    { id: 'Equipment', label: 'Devices', icon: Wrench, adminOnly: true },
    { id: 'Sections', label: 'Disable Sections', icon: LayoutGrid, adminOnly: true },
    { id: 'Options', label: 'Hide Options', icon: Sliders, adminOnly: true },
    { id: 'Valves', label: 'Valves & Flow', icon: Droplets, adminOnly: true },
    { id: 'Notifications', label: 'Notifications', icon: Bell },
  ];
  const visibleTabs = tabMeta.filter((t) => !t.adminOnly || userTier === 'Admin');
  const sections = visibleTabs.map((t) => t.id);
  const rawTab = searchParams.get('tab');
  const activeTab: SettingsSection = sections.includes(rawTab as SettingsSection)
    ? (rawTab as SettingsSection)
    : 'Profile';
  const isAdminPanelTab =
    activeTab === 'Sections' || activeTab === 'Options' || activeTab === 'Valves';
  const [profileName, setProfileName] = useState(
    () => currentUser?.operatorId ?? currentUser?.username ?? ''
  );
  const [profilePhone, setProfilePhone] = useState(
    () => currentUser?.phoneNumber ?? ''
  );
  const [profileAvatar, setProfileAvatar] = useState<string | null>(
    () => currentUser?.avatarUrl ?? null
  );
  const [savingProfile, setSavingProfile] = useState(false);
  const [profileError, setProfileError] = useState('');
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [draftOverride, setDraftOverride] = useState<Partial<typeof settings> | null>(null);
  const [telemetryOverride, setTelemetryOverride] = useState<string | null>(null);
  const [tankLowOverride, setTankLowOverride] = useState<string | null>(null);
  const [tankHighOverride, setTankHighOverride] = useState<string | null>(null);
  const [settingsError, setSettingsError] = useState('');

  const draft = draftOverride ? { ...settings, ...draftOverride } : settings;
  const telemetryInput = telemetryOverride ?? String(settings.telemetryIntervalSec);
  const tankLowInput = tankLowOverride ?? String(settings.tankLowWarningPct);
  const tankHighInput = tankHighOverride ?? String(settings.tankHighWarningPct);
  const setDraft = (updater: (prev: typeof settings) => typeof settings) => {
    setDraftOverride((prev) => {
      const current = prev ? { ...settings, ...prev } : settings;
      return updater(current);
    });
  };

  const handleAvatarSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setProfileError('');
    try {
      const compressed = await compressAvatarFile(file);
      setProfileAvatar(compressed);
    } catch (err) {
      setProfileError(err instanceof Error ? err.message : 'Unable to process image.');
    }
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setProfileError('');
    setSavingProfile(true);
    try {
      const updated = await updateUserProfile({
        displayName: profileName,
        phoneNumber: profilePhone,
        avatarUrl: profileAvatar ?? '',
      });
      setProfileName(updated.operatorId || updated.username);
      setProfilePhone(updated.phoneNumber ?? '');
      setProfileAvatar(updated.avatarUrl ?? null);
    } catch (err) {
      setProfileError(err instanceof Error ? err.message : 'Could not update profile.');
    } finally {
      setSavingProfile(false);
    }
  };

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    if (activeTab === 'Profile') {
      void handleSaveProfile(e);
      return;
    }
    setSettingsError('');
    const intervalSec = Math.min(60, Math.max(1, Math.round(Number(telemetryInput) || 2)));
    const lowPct = Math.round(Number(tankLowInput));
    const highPct = Math.round(Number(tankHighInput));
    if (!Number.isFinite(lowPct) || !Number.isFinite(highPct) || lowPct < 5 || highPct > 98 || lowPct >= highPct) {
      setSettingsError('Low tank marker (%) must be below High tank marker (%) within 5–98%.');
      return;
    }
    updateSettings({
      ...draft,
      telemetryIntervalSec: intervalSec,
      tankLowWarningPct: lowPct,
      tankHighWarningPct: highPct,
    });
    setDraftOverride(null);
    setTelemetryOverride(null);
    setTankLowOverride(null);
    setTankHighOverride(null);
  };

  return (
    <div className="space-y-3 sm:space-y-3.5">
      <PageHeader
        eyebrow={`Preferences · ${activeTab}`}
        title="Settings"
        subtitle="Profile, workspace defaults, guardrails, and backend endpoint."
        infoTitle="Account & Persistence"
        infoText="Expand Settings in the left navigation bar to switch between Profile, General, Appearance, Equipment, Notifications, and Integrations."
        right={
          <Badge tone={backendStatus === 'connected' ? 'green' : 'neutral'} dot>
            {backendStatus === 'connected' ? 'Synced' : 'Local'}
          </Badge>
        }
      />

      {/* Settings Tabs Strip */}
      <div className="flex flex-wrap gap-1.5 rounded-lg border border-[#D4E2CF] bg-white p-1.5">
        {visibleTabs.map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setSearchParams({ tab: tab.id }, { replace: true })}
              className={`inline-flex cursor-pointer items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition-colors ${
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

      {isAdminPanelTab ? (
        <SettingsAdminPanels tab={activeTab} />
      ) : (
      /* Active Settings Form */
      <form
        onSubmit={handleSave}
        className="rounded-lg border border-[#D4E2CF] bg-white p-3.5 sm:p-4"
      >
          {activeTab === 'Profile' && (
            <div className="space-y-3.5">
              <div className="gsv-section-head -mx-3.5 -mt-3.5 mb-3 rounded-t-[7px] px-4 py-2.5 sm:-mx-4 sm:-mt-4">
                <h2 className="gsv-heading">User Profile</h2>
              </div>

              {profileError && (
                <div className="rounded-md border border-[#F3C4C1] bg-[#FDECEA] px-3 py-2 text-xs text-[#A82019]">
                  {profileError}
                </div>
              )}

              <div className="flex flex-wrap items-center gap-4 rounded-lg border border-[#E5EDE2] bg-[#FAFBF9] p-3">
                <div className="relative flex h-16 w-16 shrink-0 items-center justify-center overflow-hidden rounded-full border-2 border-[#C8DFBD] bg-[#EAF4E4] text-lg font-bold text-[#2D6E15]">
                  {profileAvatar ? (
                    <img
                      src={profileAvatar}
                      alt={profileName || 'User avatar'}
                      className="h-full w-full object-cover"
                    />
                  ) : profileName.trim() ? (
                    profileName.trim().slice(0, 1).toUpperCase()
                  ) : (
                    <User className="h-7 w-7" />
                  )}
                </div>

                <div className="min-w-0 flex-1 space-y-1.5">
                  <p className="text-xs font-semibold text-[#1E2B30]">Profile Picture</p>
                  <p className="text-[11px] text-[#74817B]">
                    Upload a PNG, JPG, or WebP photo to show across your account menu.
                  </p>
                  <div className="flex flex-wrap items-center gap-2 pt-0.5">
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept="image/png,image/jpeg,image/webp,image/gif"
                      onChange={(e) => void handleAvatarSelected(e)}
                      className="hidden"
                    />
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      onClick={() => fileInputRef.current?.click()}
                    >
                      <Camera className="h-3.5 w-3.5 text-[#3C7B1F]" />
                      {profileAvatar ? 'Change Photo' : 'Upload Photo'}
                    </Button>
                    {profileAvatar && (
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        onClick={() => setProfileAvatar(null)}
                      >
                        <Trash2 className="h-3.5 w-3.5 text-[#C82820]" />
                        Remove
                      </Button>
                    )}
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label htmlFor="profile-display-name" className="block text-xs font-medium text-[#26343A]">
                    Display Name
                  </label>
                  <input
                    id="profile-display-name"
                    type="text"
                    required
                    minLength={2}
                    maxLength={48}
                    value={profileName}
                    onChange={(e) => setProfileName(e.target.value)}
                    placeholder="Enter your name"
                    className="mt-1 h-9 w-full rounded-md border border-[#DCE3DD] bg-[#FAFBF9] px-3 text-xs text-[#26343A] focus:border-[#4E9B2A] focus:outline-none"
                  />
                </div>
                <div>
                  <label htmlFor="profile-phone-number" className="block text-xs font-medium text-[#26343A]">
                    Mobile Number <span className="font-normal text-[#74817B]">(OTP password recovery)</span>
                  </label>
                  <input
                    id="profile-phone-number"
                    type="tel"
                    value={profilePhone}
                    onChange={(e) => setProfilePhone(e.target.value)}
                    placeholder="+91 98765 43210"
                    className="mt-1 h-9 w-full rounded-md border border-[#DCE3DD] bg-[#FAFBF9] px-3 text-xs text-[#26343A] focus:border-[#4E9B2A] focus:outline-none"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-[#26343A]">
                    Account Access &amp; Assignment
                  </label>
                  <div className="mt-1 flex h-9 items-center justify-between gap-2 rounded-md border border-[#E3E9E4] bg-[#FAFBF9] px-3 text-xs">
                    <span className="truncate text-[#55625C]">
                      {currentUser?.facilityAccess ?? 'MotorOps Workspace'}
                    </span>
                    <Badge tone={userTier === 'Admin' ? 'green' : 'neutral'}>
                      {userTier === 'Admin' ? 'Admin / Manager' : 'Resident User'}
                    </Badge>
                  </div>
                </div>
              </div>
            </div>
          )}

          {activeTab === 'General' && (
            <div className="space-y-3.5">
              <div className="gsv-section-head -mx-3.5 -mt-3.5 mb-3 rounded-t-[7px] px-4 py-2.5 sm:-mx-4 sm:-mt-4">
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
                    onChange={(e) => {
                      setDraft((d) => ({ ...d, organizationName: e.target.value }));
                    }}
                    className="mt-1 h-9 w-full rounded-md border border-[#DCE3DD] bg-[#FAFBF9] px-3 text-xs text-[#26343A] focus:border-[#4E9B2A] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#26343A]">
                    Default Facility
                  </label>
                  <Select
                    size="md"
                    wrapperClassName="mt-1 w-full"
                    value={draft.defaultFacilityId}
                    onChange={(e) => {
                      setDraft((d) => ({ ...d, defaultFacilityId: e.target.value }));
                    }}
                    className="font-normal"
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
                  </Select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#26343A]">
                    Telemetry Refresh Interval (seconds)
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={60}
                    value={telemetryInput}
                    onChange={(e) => {
                      setTelemetryOverride(e.target.value);
                    }}
                    className="mt-1 h-9 w-full rounded-md border border-[#DCE3DD] bg-[#FAFBF9] px-3 font-mono text-xs text-[#26343A] focus:border-[#4E9B2A] focus:outline-none"
                  />
                </div>
              </div>
            </div>
          )}

          {activeTab === 'Appearance' && (
            <div className="space-y-3.5">
              <div className="gsv-section-head -mx-3.5 -mt-3.5 mb-3 rounded-t-[7px] px-4 py-2.5 sm:-mx-4 sm:-mt-4">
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
            <div className="space-y-3.5">
              <div className="gsv-section-head -mx-3.5 -mt-3.5 mb-3 rounded-t-[7px] px-4 py-2.5 sm:-mx-4 sm:-mt-4">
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
                    max={90}
                    value={tankLowInput}
                    onChange={(e) => {
                      setTankLowOverride(e.target.value);
                    }}
                    className="mt-1 h-9 w-full rounded-md border border-[#DCE3DD] bg-[#FAFBF9] px-3 font-mono text-xs text-[#26343A] focus:border-[#4E9B2A] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#26343A]">
                    High Tank Level Marker (%)
                  </label>
                  <input
                    type="number"
                    min={10}
                    max={98}
                    value={tankHighInput}
                    onChange={(e) => {
                      setTankHighOverride(e.target.value);
                    }}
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
              <div className="gsv-section-head -mx-3.5 -mt-3.5 mb-3 rounded-t-[7px] px-4 py-2.5 sm:-mx-4 sm:-mt-4">
                <h2 className="gsv-heading">Notification Preferences</h2>
              </div>
              {[
                {
                  key: 'notifyCriticalAlarms' as const,
                  title: 'Critical Alarm Banner & Toast',
                  desc: 'Surface critical alerts immediately inside the workspace.',
                },
                {
                  key: 'notifyModeChanges' as const,
                  title: 'Operating Mode Switches',
                  desc: 'Log and notify when systems change between AUTO and MANUAL.',
                },
                {
                  key: 'notifyOfflineControllers' as const,
                  title: 'Controller Offline Alert',
                  desc: 'Notify when a connected controller goes offline.',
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

          {settingsError && activeTab !== 'Profile' && (
            <div className="mt-3 rounded-md border border-[#F3C4C1] bg-[#FDECEA] px-3 py-2 text-xs text-[#A82019]">
              {settingsError}
            </div>
          )}

          <div className="mt-4 flex items-center justify-end border-t border-[#EEF2EE] pt-3">
            <Button type="submit" variant="primary" disabled={activeTab === 'Profile' && savingProfile}>
              <Save className="h-3.5 w-3.5" />
              {activeTab === 'Profile'
                ? savingProfile
                  ? 'Saving Profile…'
                  : 'Save Profile'
                : 'Save Settings'}
            </Button>
          </div>
      </form>
      )}
    </div>
  );
};
