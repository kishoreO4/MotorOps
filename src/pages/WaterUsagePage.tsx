import React, { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  Droplets,
  FileWarning,
  Plus,
  RotateCcw,
  ShieldBan,
  Trash2,
  Zap,
} from 'lucide-react';
import { useApp } from '../app/AppContext';
import { Badge } from '../components/ui/Badge';
import { Button } from '../components/ui/Button';
import { InfoTip } from '../components/ui/InfoTip';
import { PageHeader } from '../components/ui/PageHeader';
import { AddHouseModal } from '../components/workspace/BlockHouseModals';
import { HomeExtensionNav } from '../components/workspace/HomeExtensionNav';

export const WaterUsagePage: React.FC = () => {
  const { scadaSystems, triggerHouseBurst, resetHouseLimit, removeHouse, userTier } = useApp();
  const blocks = Object.values(scadaSystems);
  const [blockFilter, setBlockFilter] = useState<string>('ALL');
  const [addHouseOpen, setAddHouseOpen] = useState(false);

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
          blockName: blk.blockCode,
          outletOpen: blk.outletValveState === 'OPEN',
          house,
        });
      }
    }
    return out;
  }, [blockFilter, blocks]);

  const totalHousesCount = blocks.reduce((s, b) => s + b.destinationTank.floorUsers.length, 0);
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
      <HomeExtensionNav />

      <PageHeader
        eyebrow="Home · Quotas"
        title="Water Usage & Limits"
        subtitle={`Water usage across ${blocks.length} ${blocks.length === 1 ? 'block' : 'blocks'} (${totalHousesCount} ${totalHousesCount === 1 ? 'house' : 'houses'}).`}
        infoTitle="Short-Period Excess & Cutoff Rule"
        infoText="If any house exceeds 120 L within a short monitoring burst, an Excess Usage Notice report is generated, a hard cap is assigned, and water supply cuts off (0 L/min) once reached."
        right={
          <div className="flex items-center gap-2">
            {blocks.length > 0 && (
              <Button size="sm" variant="primary" onClick={() => setAddHouseOpen(true)}>
                <Plus className="h-3.5 w-3.5" />
                Add House
              </Button>
            )}
            <Badge tone={cutoffCount > 0 ? 'red' : 'green'} dot>
              {cutoffCount} Cutoffs
            </Badge>
            <Badge tone="neutral">{userTier}</Badge>
          </div>
        }
      />

      {/* Measured Water Summary KPIs */}
      <div className="grid grid-cols-2 gap-2.5 sm:gap-4 lg:grid-cols-4">
        <div className="rounded-lg border border-[#E3E9E4] border-t-2 border-t-[#4E9B2A] bg-white p-3 sm:p-4">
          <div className="flex items-center justify-between gap-1 text-[11px] sm:text-xs text-[#5E6D66]">
            <span className="flex items-center gap-1 font-medium">
              Water Used
              <InfoTip
                title="Total Complex Consumption"
                content={`Sum of ${totalHousesCount} ${totalHousesCount === 1 ? 'house meter' : 'house meters'}.`}
              />
            </span>
            <Droplets className="h-4 w-4 shrink-0 text-[#4E9B2A]" />
          </div>
          <p className="mt-1.5 font-mono text-xl sm:text-2xl font-semibold tabular-nums text-[#26343A]">
            {Math.round(totalComplexLiters).toLocaleString()}{' '}
            <span className="text-xs sm:text-sm font-normal text-[#74817B]">L</span>
          </p>
        </div>

        <div className="rounded-lg border border-[#E3E9E4] border-t-2 border-t-[#4E9B2A] bg-white p-3 sm:p-4">
          <div className="flex items-center justify-between gap-1 text-[11px] sm:text-xs text-[#5E6D66]">
            <span className="flex items-center gap-1 font-medium">
              Live Flow
              <InfoTip
                title="Live Distribution Flow"
                content="Active flow after valve and cutoff checks."
              />
            </span>
            <Zap className="h-4 w-4 shrink-0 text-[#4E9B2A]" />
          </div>
          <p className="mt-1.5 font-mono text-xl sm:text-2xl font-semibold tabular-nums text-[#26343A]">
            {activeFlowLpm.toFixed(1)}{' '}
            <span className="text-xs sm:text-sm font-normal text-[#74817B]">L/m</span>
          </p>
        </div>

        <div className="rounded-lg border border-[#E3E9E4] border-t-2 border-t-[#D1602D] bg-white p-3 sm:p-4">
          <div className="flex items-center justify-between gap-1 text-[11px] sm:text-xs text-[#5E6D66]">
            <span className="flex items-center gap-1 font-medium">
              Quota Caps
              <InfoTip
                title="Houses Assigned Quota"
                content="Houses with an active burst quota limit. Review violation notices under Reports."
              />
            </span>
            <FileWarning className="h-4 w-4 shrink-0 text-[#D1602D]" />
          </div>
          <p className="mt-1.5 font-mono text-xl sm:text-2xl font-semibold tabular-nums text-[#26343A]">
            {quotaAssignedCount}
          </p>
          <p className="mt-1 text-[11px]">
            <Link to="/reports" className="font-medium text-[#4E9B2A] hover:underline">
              Notice Reports →
            </Link>
          </p>
        </div>

        <div className="rounded-lg border border-[#E3E9E4] border-t-2 border-t-[#C82820] bg-white p-3 sm:p-4">
          <div className="flex items-center justify-between gap-1 text-[11px] sm:text-xs text-[#5E6D66]">
            <span className="flex items-center gap-1 font-medium">
              Cut Off
              <InfoTip
                title="Supply Cut Off (0 L/min)"
                content="Houses cut off after exceeding their assigned limit. Requires Admin reset to restore supply."
              />
            </span>
            <ShieldBan className="h-4 w-4 shrink-0 text-[#C82820]" />
          </div>
          <p className="mt-1.5 font-mono text-xl sm:text-2xl font-semibold tabular-nums text-[#26343A]">
            {cutoffCount}
          </p>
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
            All Blocks ({totalHousesCount} {totalHousesCount === 1 ? 'House' : 'Houses'})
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
              {blk.blockCode}
            </button>
          ))}
        </div>
        <span className="text-[11px] text-[#74817B]">
          Short burst limit: <span className="font-mono font-semibold text-[#26343A]">120 L</span>
        </span>
      </div>

      {/* House Consumption & Limit Enforcement Table / Mobile Cards */}
      <div className="overflow-hidden rounded-lg border border-[#E3E9E4] bg-white">
        {/* Mobile card list (<768px) */}
        <div className="divide-y divide-[#EEF2EE] md:hidden">
          {rows.length === 0 ? (
            <div className="px-4 py-8 text-center text-xs text-[#74817B]">
              {blocks.length === 0
                ? 'No blocks configured yet. Add a block first, then add houses.'
                : 'No houses added yet. Click Add House above to connect houses.'}
            </div>
          ) : (
            rows.map(({ systemId, blockName, outletOpen, house }) => {
              const effFlow =
                house.cutoffActive || !outletOpen || !house.drawingWater ? 0 : house.flowRateLpm;
              return (
                <div
                  key={`m-${systemId}-${house.id}`}
                  className={`p-3 space-y-2 text-xs ${
                    house.cutoffActive ? 'bg-[#FDECEA]/35' : ''
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <p className="font-semibold text-[#26343A]">{house.userName}</p>
                      <p className="font-mono text-[10.5px] text-[#74817B]">
                        {blockName}
                        {house.floorLabel ? ` · ${house.floorLabel}` : ''}
                      </p>
                    </div>
                    {house.cutoffActive ? (
                      <Badge tone="red" dot>
                        CUTOFF
                      </Badge>
                    ) : house.assignedLimitLiters !== null ? (
                      <Badge tone="orange" dot>
                        Cap {house.assignedLimitLiters} L
                      </Badge>
                    ) : !outletOpen ? (
                      <Badge tone="neutral">CLOSED</Badge>
                    ) : house.drawingWater ? (
                      <Badge tone="green" dot>
                        FLOWING
                      </Badge>
                    ) : (
                      <Badge tone="neutral">IDLE</Badge>
                    )}
                  </div>

                  <div className="grid grid-cols-3 gap-2 rounded bg-[#FAFBF9] px-2.5 py-2 font-mono text-[11px]">
                    <div>
                      <span className="block text-[9.5px] text-[#74817B]">Flow</span>
                      <span className="font-semibold text-[#26343A]">{effFlow.toFixed(1)} L/m</span>
                    </div>
                    <div>
                      <span className="block text-[9.5px] text-[#74817B]">Burst</span>
                      <span className="font-semibold text-[#26343A]">
                        {house.shortWindowLiters.toFixed(0)}/{house.shortWindowLimitLiters} L
                      </span>
                    </div>
                    <div>
                      <span className="block text-[9.5px] text-[#74817B]">Total</span>
                      <span className="font-semibold text-[#26343A]">
                        {house.dailyLiters.toFixed(1)} L
                      </span>
                    </div>
                  </div>

                  <div className="flex items-center justify-end gap-1.5">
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
                      >
                        <AlertTriangle className="h-3 w-3 text-[#D1602D]" />
                        {house.assignedLimitLiters !== null ? 'Draw +40 L' : 'Test +125 L'}
                      </Button>
                    )}
                    {(house.assignedLimitLiters !== null || house.cutoffActive) && (
                      <Button
                        size="sm"
                        variant="primary"
                        onClick={() => resetHouseLimit(systemId, house.id)}
                      >
                        <RotateCcw className="h-3 w-3" />
                        Reset
                      </Button>
                    )}
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => void removeHouse(systemId, house.id)}
                      title={`Remove ${house.userName}`}
                    >
                      <Trash2 className="h-3.5 w-3.5 text-[#74817B] hover:text-[#C82820]" />
                    </Button>
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* Desktop / Tablet horizontal-safe table (>=768px) */}
        <div className="hidden overflow-x-auto md:block">
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-[#E3E9E4] bg-[#FAFBF9] text-[10.5px] font-semibold uppercase tracking-wider text-[#74817B] [&_th]:whitespace-nowrap">
                <th className="px-3.5 py-2.5">Block / House</th>
                <th className="px-3.5 py-2.5">Floor</th>
                <th className="px-3.5 py-2.5">Live Flow</th>
                <th className="px-3.5 py-2.5">Burst Draw</th>
                <th className="px-3.5 py-2.5">Total</th>
                <th className="px-3.5 py-2.5">Limit</th>
                <th className="px-3.5 py-2.5">Status</th>
                <th className="px-3.5 py-2.5 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#EEF2EE]">
              {rows.length === 0 ? (
                <tr>
                  <td colSpan={8} className="px-4 py-8 text-center text-xs text-[#74817B]">
                    {blocks.length === 0
                      ? 'No blocks configured yet. Add a block first, then add houses.'
                      : 'No houses added yet. Click Add House above to connect houses.'}
                  </td>
                </tr>
              ) : (
                rows.map(({ systemId, blockName, outletOpen, house }) => {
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
                          {blockName} · {house.unitLabel}
                        </p>
                      </td>
                      <td className="px-4 py-3 font-mono text-[#55625C]">
                        {house.floorLabel || '—'}
                      </td>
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
                              title="Test burst limit evaluation"
                            >
                              <AlertTriangle className="h-3 w-3 text-[#D1602D]" />
                              {house.assignedLimitLiters !== null ? 'Draw +40 L' : 'Test +125 L'}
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
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => void removeHouse(systemId, house.id)}
                            title={`Remove ${house.userName}`}
                          >
                            <Trash2 className="h-3.5 w-3.5 text-[#74817B] hover:text-[#C82820]" />
                          </Button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      <AddHouseModal
        open={addHouseOpen}
        onClose={() => setAddHouseOpen(false)}
        defaultSystemId={blockFilter !== 'ALL' ? blockFilter : blocks[0]?.systemId}
      />
    </div>
  );
};
