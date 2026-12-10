import React from 'react';
import { Radio, Server } from 'lucide-react';
import { useApp } from '../../app/AppContext';
import { InfoTip } from './InfoTip';

interface DemoModeBannerProps {
  compact?: boolean;
}

export const DemoModeBanner: React.FC<DemoModeBannerProps> = ({ compact = false }) => {
  const { backendStatus, vcsCloudConnected, hardwareConnected } = useApp();

  // Only render the compact Topbar indicator + clickable (i) info popover;
  // full-width banners on every page are removed for a cleaner, uncluttered UI.
  if (!compact) return null;

  if (hardwareConnected) {
    return (
      <div className="inline-flex items-center gap-1.5">
        <span className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md border border-[#C8DFBD] bg-gradient-to-r from-[#EAF4E4] to-[#F4FAF0] px-2.5 py-1 font-mono text-[10px] font-semibold tracking-wide text-[#3C7B1F]">
          <Radio className="h-3 w-3 text-[#4E9B2A]" />
          LIVE HARDWARE
        </span>
        <InfoTip
          align="right"
          title="Live Hardware Connected"
          content="Receiving live voltage, current, and tank level readings from your controller hardware."
        />
      </div>
    );
  }

  const label =
    backendStatus === 'connected'
      ? 'SYSTEM LIVE'
      : vcsCloudConnected
        ? 'CLOUD LIVE (VCS)'
        : 'OFFLINE';

  return (
    <div className="inline-flex items-center gap-1.5">
      <span className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md border border-[#D4E2CE] bg-gradient-to-r from-[#F4FAF0] to-white px-2.5 py-1 font-mono text-[10px] font-medium tracking-wide text-[#3C6825]">
        <Server className="h-3 w-3 text-[#4E9B2A]" />
        {label}
      </span>
      <InfoTip
        align="right"
        title={
          backendStatus === 'connected'
            ? 'Backend Connected'
            : vcsCloudConnected
              ? 'VCS Cloud Live Sync'
              : 'Offline Mode'
        }
        content={
          backendStatus === 'connected'
            ? 'App & server synced live. Ready to receive controller updates.'
            : vcsCloudConnected
              ? 'Synced live with your controller workspace through VCS Cloud.'
              : 'Server unreachable; local workspace changes stay in browser memory.'
        }
      />
    </div>
  );
};
