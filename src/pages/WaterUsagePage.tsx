import React, { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  Droplets,
  FileWarning,
  Plus,
  Power,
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
import { ResidentSetupCard } from '../components/workspace/EspPairingModal';

export const WaterUsagePage: React.FC = () => {
  const {
    currentUser,
    scadaSystems,
    triggerHouseBurst,
    toggleHouseSupply,
    resetHouseLimit,
    removeHouse,
    userTier,
    modConfig,
  } = useApp();
  const blocks = Object.values(scadaSystems);
  const [blockFilter, setBlockFilter] = useState<string>('ALL');
  const [addHouseOpen, setAddHouseOpen] = useState(false);
  const [addHouseSystemId, setAddHouseSystemId] = useState<string | undefined>(undefined);

  const visibleBlocks = useMemo(
    () => (blockFilter === 'ALL' ? blocks : blocks.filter((b) => b.systemId === blockFilter)),
    [blockFilter, blocks]
  );

  const openAddHouseFor = (systemId?: string) => {
    setAddHouseSystemId(systemId ?? (blockFilter !== 'ALL' ? blockFilter : blocks[0]?.systemId));
    setAddHouseOpen(true);
  };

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
    <div className="flex flex-1 flex-col space-y-2.5 sm:space-y-3">
      <PageHeader
        eyebrow="Home · Quotas"
        title="Water Usage & Limits"
        subtitle={`Water usage across ${blocks.length} ${blocks.length === 1 ? 'block' : 'blocks'} (${totalHousesCount} ${totalHousesCount === 1 ? 'house' : 'houses'}).`}
        infoTitle="Short-Period Excess & Cutoff Rule"
        infoText="If any house exceeds 120 L within a short monitoring burst, an Excess Usage Notice report is generated, a hard cap is assigned, and water supply cuts off (0 L/min) once reached."
        right={
          <div className="flex flex-wrap items-center gap-2">
            {userTier === 'Admin' && blocks.length > 0 && !modConfig.hiddenOptions.houseQuotaActions && (
              <Button size="sm" variant="primary" onClick={() => openAddHouseFor()}>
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

      <ResidentSetupCard />

      {/* Measured Water Summary KPIs */}
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 sm:gap-3">
        <div className="flex flex-col justify-between rounded-lg border border-[#E3E9E4] border-t-2 border-t-[#4E9B2A] bg-white p-2.5 sm:p-3.5">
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
          <p className="mt-1 font-mono text-lg sm:text-2xl font-semibold tabular-nums text-[#26343A]">
            {Math.round(totalComplexLiters).toLocaleString()}{' '}
            <span className="text-xs sm:text-sm font-normal text-[#74817B]">L</span>
          </p>
        </div>

        <div className="flex flex-col justify-between rounded-lg border border-[#E3E9E4] border-t-2 border-t-[#4E9B2A] bg-white p-2.5 sm:p-3.5">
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
          <p className="mt-1 font-mono text-lg sm:text-2xl font-semibold tabular-nums text-[#26343A]">
            {activeFlowLpm.toFixed(1)}{' '}
            <span className="text-xs sm:text-sm font-normal text-[#74817B]">L/m</span>
          </p>
        </div>

        <div className="flex flex-col justify-between rounded-lg border border-[#E3E9E4] border-t-2 border-t-[#D1602D] bg-white p-2.5 sm:p-3.5">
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
          <div className="mt-1 flex flex-wrap items-baseline justify-between gap-1.5">
            <p className="font-mono text-lg sm:text-2xl font-semibold tabular-nums text-[#26343A]">
              {quotaAssignedCount}
            </p>
            <Link to="/reports" className="text-[11px] font-medium text-[#4E9B2A] hover:underline">
              Reports →
            </Link>
          </div>
        </div>

        <div className="flex flex-col justify-between rounded-lg border border-[#E3E9E4] border-t-2 border-t-[#C82820] bg-white p-2.5 sm:p-3.5">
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
          <p className="mt-1 font-mono text-lg sm:text-2xl font-semibold tabular-nums text-[#26343A]">
            {cutoffCount}
          </p>
        </div>
      </div>

      {/* Block Filter Pills */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#E3E9E4] bg-white px-3 py-2">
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

      {/* House Consumption & Quota Cards Container */}
      <section className="flex flex-1 flex-col overflow-hidden rounded-lg border border-[#D4E2CF] bg-white shadow-[0_1px_4px_rgba(38,52,58,0.04)]">
        <div className="gsv-section-head flex flex-wrap items-center justify-between gap-2 px-4 py-2.5">
          <div className="flex items-center gap-2">
            <h2 className="gsv-heading">House Connections ({rows.length})</h2>
            <InfoTip
              title="Per-House Water Quota Cards"
              content="Displays live flow, short-window burst progress against the 120 L limit, total liters, and supply status per house."
            />
          </div>
          <span className="font-mono text-[11px] font-medium text-[#2F4C28]">
            Burst Cap: 120 L
          </span>
        </div>

        <div className="flex flex-1 flex-col p-3 sm:p-3.5">
          {rows.length === 0 ? (
            visibleBlocks.length === 0 ? (
              <div className="flex flex-1 items-center justify-center rounded-md border border-dashed border-[#C8DFBD] bg-[#FAFBF9] px-4 py-6 text-center text-xs text-[#74817B]">
                No blocks configured yet. Add a block first, then add houses.
              </div>
            ) : (
              <div className="flex flex-1 flex-col justify-between gap-3">
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
                  {visibleBlocks.map((blk) => {
                    const outletOpen = blk.outletValveState === 'OPEN';
                    return (
                      <div
                        key={blk.systemId}
                        className="flex flex-col justify-between gap-2.5 rounded-lg border border-[#DCE5DA] border-t-[3px] border-t-[#4E9B2A] bg-[#FAFBF9] p-3"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <p className="truncate text-sm font-bold text-[#1E2B30]">
                              {blk.blockCode}
                            </p>
                            <p className="truncate font-mono text-[10.5px] text-[#74817B]">
                              {blk.destinationTank.tag} · 0 houses
                            </p>
                          </div>
                          <Badge tone={outletOpen ? 'green' : 'neutral'} dot>
                            {outletOpen ? 'OUTLET OPEN' : 'CLOSED'}
                          </Badge>
                        </div>

                        <div className="grid grid-cols-2 gap-2 rounded-md border border-[#E5EDE2] bg-white px-2.5 py-2 font-mono text-xs">
                          <div>
                            <span className="block text-[9.5px] uppercase tracking-wide text-[#74817B]">
                              Flow
                            </span>
                            <span className="font-bold tabular-nums text-[#26343A]">
                              0.0 <span className="text-[10px] font-normal text-[#74817B]">L/m</span>
                            </span>
                          </div>
                          <div>
                            <span className="block text-[9.5px] uppercase tracking-wide text-[#74817B]">
                              Cap Rule
                            </span>
                            <span className="font-bold tabular-nums text-[#26343A]">120 L</span>
                          </div>
                        </div>

                        {userTier === 'Admin' && !modConfig.hiddenOptions.houseQuotaActions && (
                          <Button
                            size="sm"
                            variant="secondary"
                            className="w-full"
                            onClick={() => openAddHouseFor(blk.systemId)}
                          >
                            <Plus className="h-3.5 w-3.5 text-[#4E9B2A]" />
                            Add House to {blk.blockCode}
                          </Button>
                        )}
                      </div>
                    );
                  })}
                </div>

                <div className="rounded-md border border-dashed border-[#C8DFBD] bg-[#FAFBF9] px-3 py-3 text-center text-xs text-[#74817B]">
                  No houses added yet. Click <span className="font-semibold text-[#26343A]">Add House</span> above or inside a block card to track per-house meters and cutoffs.
                </div>
              </div>
            )
          ) : (
            <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-3">
              {rows.map(({ systemId, blockName, outletOpen, house }) => {
                const effFlow =
                  house.cutoffActive || !outletOpen || !house.drawingWater ? 0 : house.flowRateLpm;
                const burstPct = Math.min(
                  100,
                  Math.round((house.shortWindowLiters / house.shortWindowLimitLiters) * 100)
                );
                const isMyHouse = currentUser?.assignedHouseId === house.id;
                const canControlPrivate = userTier === 'Admin' || isMyHouse;

                return (
                  <div
                    key={`${systemId}-${house.id}`}
                    className={`flex flex-col justify-between rounded-lg border border-t-[3px] p-3.5 transition-shadow hover:shadow-sm ${
                      house.cutoffActive
                        ? 'border-[#F3C4C1] border-t-[#C82820] bg-[#FDECEA]/35'
                        : house.assignedLimitLiters !== null
                          ? 'border-[#F0CFC0] border-t-[#D1602D] bg-[#FCEFE8]/35'
                          : isMyHouse
                            ? 'border-[#7CBE5D] border-t-[#2D6E15] bg-[#F3FAF0]'
                            : 'border-[#DCE5DA] border-t-[#4E9B2A] bg-[#FAFBF9]'
                    }`}
                  >
                    <div className="space-y-3">
                      {/* Card Top: House + Status */}
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <p className="truncate text-sm font-bold text-[#1E2B30]">
                              {house.userName}
                            </p>
                            {isMyHouse && <Badge tone="green">Your House</Badge>}
                          </div>
                          <p className="truncate font-mono text-[10.5px] text-[#74817B]">
                            {blockName} · {house.unitLabel}
                            {house.floorLabel ? ` · ${house.floorLabel}` : ''}
                            {isMyHouse && house.espDeviceCode ? ` · Device ${house.espDeviceCode}` : ''}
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

                      {/* Metric Grid */}
                      <div className="grid grid-cols-3 gap-2 rounded-md border border-[#E5EDE2] bg-white p-2.5 font-mono text-xs">
                        <div>
                          <span className="block text-[9.5px] uppercase tracking-wide text-[#74817B]">
                            Flow
                          </span>
                          <span className="font-bold tabular-nums text-[#26343A]">
                            {effFlow.toFixed(1)}{' '}
                            <span className="text-[10px] font-normal text-[#74817B]">L/m</span>
                          </span>
                        </div>
                        <div>
                          <span className="block text-[9.5px] uppercase tracking-wide text-[#74817B]">
                            Total
                          </span>
                          <span className="font-bold tabular-nums text-[#26343A]">
                            {house.dailyLiters.toFixed(1)}{' '}
                            <span className="text-[10px] font-normal text-[#74817B]">L</span>
                          </span>
                        </div>
                        <div>
                          <span className="block text-[9.5px] uppercase tracking-wide text-[#74817B]">
                            Limit
                          </span>
                          <span
                            className={`font-bold tabular-nums ${
                              house.assignedLimitLiters !== null
                                ? 'text-[#D1602D]'
                                : 'text-[#55625C]'
                            }`}
                          >
                            {house.assignedLimitLiters !== null
                              ? `${house.assignedLimitLiters} L`
                              : 'None'}
                          </span>
                        </div>
                      </div>

                      {/* Burst Window Progress */}
                      <div className="space-y-1">
                        <div className="flex items-center justify-between text-[10.5px]">
                          <span className="font-medium text-[#55625C]">Burst Window</span>
                          <span className="font-mono font-semibold tabular-nums text-[#26343A]">
                            {house.shortWindowLiters.toFixed(0)} / {house.shortWindowLimitLiters} L
                          </span>
                        </div>
                        <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#E6ECE5]">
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
                      </div>
                    </div>

                    {/* Actions Footer */}
                    {!modConfig.hiddenOptions.houseQuotaActions && (
                      <div className="mt-3 flex flex-wrap items-center justify-end gap-1.5 border-t border-[#E6ECE5] pt-2.5">
                        {canControlPrivate && !house.cutoffActive && (
                          <Button
                            size="sm"
                            variant={house.drawingWater ? 'primary' : 'secondary'}
                            onClick={() =>
                              void toggleHouseSupply(systemId, house.id, !house.drawingWater)
                            }
                            title="Private house water supply toggle"
                          >
                            <Power className="h-3 w-3" />
                            {house.drawingWater ? 'Water ON' : 'Water OFF'}
                          </Button>
                        )}
                        {canControlPrivate && !house.cutoffActive && (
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
                        {userTier === 'Admin' &&
                          (house.assignedLimitLiters !== null || house.cutoffActive) && (
                            <Button
                              size="sm"
                              variant="primary"
                              onClick={() => resetHouseLimit(systemId, house.id)}
                            >
                              <RotateCcw className="h-3 w-3" />
                              Reset Limit
                            </Button>
                          )}
                        {userTier === 'Admin' && (
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => void removeHouse(systemId, house.id)}
                            title={`Remove ${house.userName}`}
                          >
                            <Trash2 className="h-3.5 w-3.5 text-[#74817B] hover:text-[#C82820]" />
                          </Button>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </section>

      <AddHouseModal
        open={addHouseOpen}
        onClose={() => setAddHouseOpen(false)}
        defaultSystemId={addHouseSystemId ?? (blockFilter !== 'ALL' ? blockFilter : blocks[0]?.systemId)}
      />
    </div>
  );
};
