import React, { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  Droplets,
  FileWarning,
  RotateCcw,
  ShieldBan,
  Zap,
} from 'lucide-react';
import { useApp } from '../app/AppContext';
import { Badge } from '../components/ui/Badge';
import { Button } from '../components/ui/Button';
import { DemoModeBanner } from '../components/ui/DemoModeBanner';
import { HomeExtensionNav } from '../components/workspace/HomeExtensionNav';

export const WaterUsagePage: React.FC = () => {
  const { scadaSystems, triggerHouseBurst, resetHouseLimit, userTier } = useApp();
  const blocks = Object.values(scadaSystems);
  const [blockFilter, setBlockFilter] = useState<string>('ALL');

  const rows = useMemo(() => {
    const out: {
      systemId: string;
      blockName: string;
      outletOpen: boolean;
      house: (typeof blocks)[number]['destinationTank']['floorUsers'][number];
    }[] = [];
    for (const blk of blocks) {
      if (blockFilter !== 'ALL' && blk.systemId !== blockFilter) continue;
      for (const house of blk.destinationTank.floorUsers) {
        out.push({
          systemId: blk.systemId,
          blockName: `${blk.blockCode} Block`,
          outletOpen: blk.outletValveState === 'OPEN',
          house,
        });
      }
    }
    return out;
  }, [blockFilter, blocks]);

  const totalComplexLiters = blocks.reduce(
    (sum, b) => sum + b.destinationTank.floorUsers.reduce((hs, h) => hs + h.dailyLiters, 0),
    0
  );
  const activeFlowLpm = blocks.reduce(
    (sum, b) =>
      sum +
      (b.outletValveState === 'OPEN'
        ? b.destinationTank.floorUsers.reduce((hs, h) => hs + (h.cutoffActive ? 0 : h.flowRateLpm), 0)
        : 0),
    0
  );
  const quotaAssignedCount = rows.filter((r) => r.house.assignedLimitLiters !== null).length;
  const cutoffCount = rows.filter((r) => r.house.cutoffActive).length;

  return (
    <div className="space-y-5">
      <DemoModeBanner />
      <HomeExtensionNav />

      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-[#E3E9E4] pb-4">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-[#26343A]">
            House Water Usage, Short-Burst Limits &amp; Cutoffs
          </h1>
          <p className="mt-1 text-xs text-[#74817B]">
            Cumulative consumption across all 5 blocks (25 houses). Exceeding 120 L in a short window
            issues a report, assigns a quota cap, and shuts off water once reached.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Badge tone={cutoffCount > 0 ? 'red' : 'green'} dot>
            {cutoffCount} House Cutoffs Active
          </Badge>
          <Badge tone="neutral">{userTier} Session</Badge>
        </div>
      </div>

      {/* Measured Water Summary KPIs */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-lg border border-[#E3E9E4] border-t-2 border-t-[#4E9B2A] bg-white p-4">
          <div className="flex items-center justify-between text-xs text-[#74817B]">
            <span>Total Complex Consumption</span>
            <Droplets className="h-4 w-4 text-[#4E9B2A]" />
          </div>
          <p className="mt-2 font-mono text-2xl font-semibold tabular-nums text-[#26343A]">
            {Math.round(totalComplexLiters).toLocaleString()}{' '}
            <span className="text-sm font-normal text-[#74817B]">L</span>
          </p>
          <p className="mt-1 text-[11px] text-[#74817B]">Sum of all 25 house meters</p>
        </div>

        <div className="rounded-lg border border-[#E3E9E4] border-t-2 border-t-[#4E9B2A] bg-white p-4">
          <div className="flex items-center justify-between text-xs text-[#74817B]">
            <span>Live Distribution Flow</span>
            <Zap className="h-4 w-4 text-[#4E9B2A]" />
          </div>
          <p className="mt-2 font-mono text-2xl font-semibold tabular-nums text-[#26343A]">
            {activeFlowLpm.toFixed(1)}{' '}
            <span className="text-sm font-normal text-[#74817B]">L/min</span>
          </p>
          <p className="mt-1 text-[11px] text-[#74817B]">Active flow after valve &amp; cutoff checks</p>
        </div>

        <div className="rounded-lg border border-[#E3E9E4] border-t-2 border-t-[#D1602D] bg-white p-4">
          <div className="flex items-center justify-between text-xs text-[#74817B]">
            <span>Houses Assigned Quota</span>
            <FileWarning className="h-4 w-4 text-[#D1602D]" />
          </div>
          <p className="mt-2 font-mono text-2xl font-semibold tabular-nums text-[#26343A]">
            {quotaAssignedCount}
          </p>
          <p className="mt-1 text-[11px] text-[#74817B]">
            <Link to="/reports" className="font-medium text-[#4E9B2A] hover:underline">
              View Notice Reports →
            </Link>
          </p>
        </div>

        <div className="rounded-lg border border-[#E3E9E4] border-t-2 border-t-[#C82820] bg-white p-4">
          <div className="flex items-center justify-between text-xs text-[#74817B]">
            <span>Supply Cut Off (0 L/min)</span>
            <ShieldBan className="h-4 w-4 text-[#C82820]" />
          </div>
          <p className="mt-2 font-mono text-2xl font-semibold tabular-nums text-[#26343A]">
            {cutoffCount}
          </p>
          <p className="mt-1 text-[11px] text-[#74817B]">Requires Admin reset to restore supply</p>
        </div>
      </div>

      {/* Block Filter Pills */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[#E3E9E4] bg-white p-3">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => setBlockFilter('ALL')}
            className={`rounded-md border px-2.5 py-1 text-xs font-medium transition-colors ${
              blockFilter === 'ALL'
                ? 'border-[#C8DFBD] bg-[#EAF4E4] text-[#26343A] font-semibold'
                : 'border-transparent text-[#55625C] hover:bg-[#F6F8F6]'
            }`}
          >
            All Blocks (25 Houses)
          </button>
          {blocks.map((blk) => (
            <button
              key={blk.systemId}
              type="button"
              onClick={() => setBlockFilter(blk.systemId)}
              className={`rounded-md border px-2.5 py-1 text-xs font-medium transition-colors ${
                blockFilter === blk.systemId
                  ? 'border-[#C8DFBD] bg-[#EAF4E4] text-[#26343A] font-semibold'
                  : 'border-transparent text-[#55625C] hover:bg-[#F6F8F6]'
              }`}
            >
              {blk.blockCode} Block
            </button>
          ))}
        </div>
        <span className="text-[11px] text-[#74817B]">
          Short burst limit: <span className="font-mono font-semibold text-[#26343A]">120 L</span>
        </span>
      </div>

      {/* House Consumption & Limit Enforcement Table */}
      <div className="overflow-hidden rounded-lg border border-[#E3E9E4] bg-white">
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-[#E3E9E4] bg-[#FAFBF9] text-[11px] font-semibold uppercase tracking-wider text-[#74817B]">
                <th className="px-4 py-2.5">Block &amp; House</th>
                <th className="px-4 py-2.5">Floor</th>
                <th className="px-4 py-2.5">Live Flow</th>
                <th className="px-4 py-2.5">Short-Window Draw</th>
                <th className="px-4 py-2.5">Total Consumed</th>
                <th className="px-4 py-2.5">Assigned Limit</th>
                <th className="px-4 py-2.5">Supply Status</th>
                <th className="px-4 py-2.5 text-right">Actions &amp; Testing</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#EEF2EE]">
              {rows.map(({ systemId, blockName, outletOpen, house }) => {
                const effFlow =
                  house.cutoffActive || !outletOpen || !house.drawingWater ? 0 : house.flowRateLpm;
                const burstPct = Math.min(
                  100,
                  Math.round((house.shortWindowLiters / house.shortWindowLimitLiters) * 100)
                );

                return (
                  <tr
                    key={`${systemId}-${house.id}`}
                    className={house.cutoffActive ? 'bg-[#FDECEA]/35' : 'hover:bg-[#FAFBF9]'}
                  >
                    <td className="px-4 py-3">
                      <p className="font-semibold text-[#26343A]">{house.userName}</p>
                      <p className="font-mono text-[10.5px] text-[#74817B]">
                        {blockName} · Unit {house.unitLabel}
                      </p>
                    </td>
                    <td className="px-4 py-3 font-mono text-[#55625C]">{house.floorLabel}</td>
                    <td className="px-4 py-3 font-mono font-semibold tabular-nums text-[#26343A]">
                      {effFlow.toFixed(1)} L/min
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-2">
                        <div className="h-1.5 w-20 overflow-hidden rounded-full bg-[#EAEFEA]">
                          <div
                            className={`h-full rounded-full transition-all ${
                              burstPct >= 95
                                ? 'bg-[#C82820]'
                                : burstPct >= 65
                                  ? 'bg-[#D1602D]'
                                  : 'bg-[#4E9B2A]'
                            }`}
                            style={{ width: `${burstPct}%` }}
                          />
                        </div>
                        <span className="font-mono text-[11px] tabular-nums text-[#26343A]">
                          {house.shortWindowLiters.toFixed(0)}/{house.shortWindowLimitLiters} L
                        </span>
                      </div>
                    </td>
                    <td className="px-4 py-3 font-mono font-semibold tabular-nums text-[#26343A]">
                      {house.dailyLiters.toFixed(1)} L
                    </td>
                    <td className="px-4 py-3 font-mono text-[11px] text-[#55625C]">
                      {house.assignedLimitLiters !== null ? (
                        <span className="font-semibold text-[#D1602D]">
                          {house.assignedLimitLiters} L Cap
                        </span>
                      ) : (
                        'Normal (No Cap)'
                      )}
                    </td>
                    <td className="px-4 py-3">
                      {house.cutoffActive ? (
                        <Badge tone="red" dot>
                          CUTOFF · NO WATER
                        </Badge>
                      ) : house.assignedLimitLiters !== null ? (
                        <Badge tone="orange" dot>
                          LIMIT ASSIGNED
                        </Badge>
                      ) : !outletOpen ? (
                        <Badge tone="neutral">OUTLET CLOSED</Badge>
                      ) : house.drawingWater ? (
                        <Badge tone="green" dot>
                          FLOWING
                        </Badge>
                      ) : (
                        <Badge tone="neutral">IDLE</Badge>
                      )}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <div className="inline-flex items-center gap-1.5">
                        {!house.cutoffActive && (
                          <Button
                            size="sm"
                            variant="secondary"
                            onClick={() =>
                              triggerHouseBurst(
                                systemId,
                                house.id,
                                house.assignedLimitLiters !== null ? 40 : 125
                              )
                            }
                            title={
                              house.assignedLimitLiters !== null
                                ? 'Draw +40 L to reach assigned limit and trigger cutoff'
                                : 'Simulate excess short-period burst (+125 L)'
                            }
                          >
                            <AlertTriangle className="h-3 w-3 text-[#D1602D]" />
                            {house.assignedLimitLiters !== null ? 'Draw to Limit' : 'Burst +125 L'}
                          </Button>
                        )}
                        {(house.assignedLimitLiters !== null || house.cutoffActive) && (
                          <Button
                            size="sm"
                            variant="primary"
                            onClick={() => resetHouseLimit(systemId, house.id)}
                          >
                            <RotateCcw className="h-3 w-3" />
                            Reset Limit
                          </Button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
