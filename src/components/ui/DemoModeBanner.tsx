import React from 'react';
import { Radio, Server } from 'lucide-react';
import { useApp } from '../../app/AppContext';

interface DemoModeBannerProps {
  compact?: boolean;
}

export const DemoModeBanner: React.FC<DemoModeBannerProps> = ({ compact = false }) => {
  const { backendStatus, hardwareConnected } = useApp();

  if (hardwareConnected) {
    if (compact) {
      return (
        <span className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md border border-[#C8DFBD] bg-[#EAF4E4] px-2 py-0.5 font-mono text-[10px] font-semibold tracking-wide text-[#3C7B1F]">
          <Radio className="h-3 w-3 text-[#4E9B2A]" />
          LIVE HARDWARE CONNECTED
        </span>
      );
    }
    return (
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-[#C8DFBD] bg-[#EAF4E4] px-3.5 py-2 text-xs text-[#2B5A16]">
        <div className="flex items-center gap-2">
          <Radio className="h-3.5 w-3.5 shrink-0 text-[#4E9B2A]" />
          <span className="font-mono text-[11px] font-semibold tracking-wide">
            LIVE HARDWARE CONNECTED
          </span>
          <span>Receiving real-time electrical &amp; level telemetry from field controller.</span>
        </div>
      </div>
    );
  }

  if (compact) {
    return (
      <span className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md border border-[#DDE4A8] bg-[#F5F8E1] px-2 py-0.5 font-mono text-[10px] font-medium tracking-wide text-[#5B6910]">
        <Server className="h-3 w-3 text-[#4E9B2A]" />
        {backendStatus === 'connected'
          ? 'BACKEND LIVE · AWAITING HARDWARE'
          : 'LOCAL FALLBACK · SIMULATED'}
      </span>
    );
  }

  return (
    <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-[#DDE4A8] bg-[#F5F8E1]/90 px-3.5 py-2 text-xs text-[#4B570E]">
      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
        <span className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap font-mono text-[11px] font-semibold tracking-wide">
          <Server className="h-3.5 w-3.5 shrink-0 text-[#4E9B2A]" />
          {backendStatus === 'connected'
            ? 'BACKEND CONNECTED — SIMULATED HARDWARE STREAM'
            : 'DEMO MODE — SIMULATED DATA'}
        </span>
        <span className="text-[#5C681B]">
          {backendStatus === 'connected'
            ? 'Frontend & Backend synced over WebSocket; ready for hardware telemetry at POST /api/hardware/telemetry.'
            : 'Backend offline; running local frontend fallback simulation.'}
        </span>
      </div>
    </div>
  );
};
