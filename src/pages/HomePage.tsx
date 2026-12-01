import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Activity,
  ArrowRight,
  Bell,
  Building2,
  CheckCircle2,
  Cpu,
  Droplets,
  Plus,
  ShieldAlert,
  Trash2,
} from 'lucide-react';
import { useApp } from '../app/AppContext';
import { Badge } from '../components/ui/Badge';
import { Button } from '../components/ui/Button';
import { PageHeader } from '../components/ui/PageHeader';
import { AddBlockModal, AddHouseModal } from '../components/workspace/BlockHouseModals';
import { HomeExtensionNav } from '../components/workspace/HomeExtensionNav';

function getGreeting(): string {
  const hour = new Date().getHours();
  return hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';
}

export const HomePage: React.FC = () => {
  const {
    currentUser,
    userTier,
    selectedFacility,
    equipment,
    alarms,
    activities,
    activeScadaSystem,
    scadaSystems,
    setSelectedSystemId,
    deleteBlock,
  } = useApp();

  const blocks = Object.values(scadaSystems);
  const [usageBlockId, setUsageBlockId] = useState<string>(activeScadaSystem?.systemId ?? '');
  const usageBlock = (usageBlockId && scadaSystems[usageBlockId]) || activeScadaSystem;
  const [addBlockOpen, setAddBlockOpen] = useState(false);
  const [addHouseOpen, setAddHouseOpen] = useState(false);

  const totalTanks = blocks.length * 2;
  const totalHouses = blocks.reduce((sum, b) => sum + b.destinationTank.floorUsers.length, 0);
  const totalDailyKwh = blocks.reduce((acc, b) => acc + (b.energy?.dailyEnergyKwh ?? 0), 0);
  const totalWaterConsumedL = blocks.reduce(
    (sum, b) => sum + b.destinationTank.floorUsers.reduce((hs, h) => hs + h.dailyLiters, 0),
    0
  );
  const cutoffHousesCount = blocks.reduce(
    (sum, b) => sum + b.destinationTank.floorUsers.filter((h) => h.cutoffActive).length,
    0
  );

  const [greeting] = React.useState(getGreeting);

  const operationalCount = equipment.filter((e) => e.status === 'Operational').length;
  const activeAlarms = alarms.filter((a) => a.status === 'Active');
  const favoriteEquipment = equipment.filter((e) => e.favorite);

  const vs = activeScadaSystem?.autoControl.valveSchedules;

  return (
    <div className="space-y-6">
      <HomeExtensionNav />

      <PageHeader
        eyebrow={`${selectedFacility ? selectedFacility.name : 'Complex Workspace'} · ${userTier}`}
        title={`${greeting}, ${currentUser?.username ?? currentUser?.operatorId ?? 'User'}`}
        subtitle={
          activeScadaSystem
            ? `Active Telemetry: ${activeScadaSystem.supplyVoltageVolts} V · ${activeScadaSystem.motorCurrentAmps.toFixed(1)} A · ${activeScadaSystem.motorPowerKw.toFixed(2)} kW`
            : 'No blocks configured yet — add a block and houses to start monitoring.'
        }
        infoTitle="Complex Telemetry & Control Overview"
        infoText="Tracks configured apartment blocks, dual-tank levels, houses, and ESP32 hardware telemetry. Everything starts at zero until blocks/houses are added and hardware streams readings."
        right={
          <>
            <Button variant="secondary" size="sm" onClick={() => setAddBlockOpen(true)}>
              <Plus className="h-3.5 w-3.5 text-[#4E9B2A]" />
              Add Block
            </Button>
            {blocks.length > 0 && (
              <Button variant="secondary" size="sm" onClick={() => setAddHouseOpen(true)}>
                <Plus className="h-3.5 w-3.5 text-[#4E9B2A]" />
                Add House
              </Button>
            )}
            <Link to="/operations">
              <Button variant="primary" size="sm">
                <Activity className="h-3.5 w-3.5" />
                Live SCADA
              </Button>
            </Link>
          </>
        }
      />

      {/* 4 Complex KPIs */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-lg border border-[#E3E9E4] border-t-2 border-t-[#4E9B2A] bg-white p-4">
          <div className="flex items-center justify-between text-xs text-[#74817B]">
            <span>Blocks, Tanks &amp; Nodes</span>
            <CheckCircle2 className="h-4 w-4 text-[#4E9B2A]" />
          </div>
          <p className="mt-2 font-mono text-2xl font-semibold tabular-nums text-[#26343A]">
            {blocks.length} <span className="text-sm font-normal text-[#74817B]">Blocks</span> ·{' '}
            {totalTanks} <span className="text-sm font-normal text-[#74817B]">Tanks</span>
          </p>
          <p className="mt-1 text-[11px] text-[#74817B]">
            {totalHouses} {totalHouses === 1 ? 'house' : 'houses'} · {operationalCount}/{equipment.length} assets active
          </p>
        </div>

        <div className="rounded-lg border border-[#E3E9E4] border-t-2 border-t-[#4E9B2A] bg-white p-4">
          <div className="flex items-center justify-between text-xs text-[#74817B]">
            <span>Total Complex Water Used</span>
            <Droplets className="h-4 w-4 text-[#4E9B2A]" />
          </div>
          <p className="mt-2 font-mono text-2xl font-semibold tabular-nums text-[#26343A]">
            {Math.round(totalWaterConsumedL).toLocaleString()}{' '}
            <span className="text-sm font-normal text-[#74817B]">L</span>
          </p>
          <p className="mt-1 text-[11px] text-[#74817B]">
            {totalHouses === 0
              ? 'No houses configured'
              : cutoffHousesCount > 0
                ? `${cutoffHousesCount} house cutoff active`
                : `All ${totalHouses} houses within quota`}
          </p>
        </div>

        <div className="rounded-lg border border-[#E3E9E4] border-t-2 border-t-[#C82820] bg-white p-4">
          <div className="flex items-center justify-between text-xs text-[#74817B]">
            <span>Active Rule Alerts</span>
            <ShieldAlert className="h-4 w-4 text-[#C82820]" />
          </div>
          <p className="mt-2 font-mono text-2xl font-semibold tabular-nums text-[#26343A]">
            {activeAlarms.length}
          </p>
          <p className="mt-1 text-[11px] text-[#74817B]">
            Excess short-window draw &amp; Admin overrides
          </p>
        </div>

        <div className="rounded-lg border border-[#E3E9E4] border-t-2 border-t-[#D1602D] bg-white p-4">
          <div className="flex items-center justify-between text-xs text-[#74817B]">
            <span>Today&apos;s Energy ({blocks.length} {blocks.length === 1 ? 'Block' : 'Blocks'})</span>
            <Cpu className="h-4 w-4 text-[#D1602D]" />
          </div>
          <p className="mt-2 font-mono text-2xl font-semibold tabular-nums text-[#26343A]">
            {totalDailyKwh.toFixed(1)}{' '}
            <span className="text-sm font-normal text-[#74817B]">kWh</span>
          </p>
          <p className="mt-1 text-[11px] text-[#74817B]">
            <Link to="/energy" className="font-medium text-[#4E9B2A] hover:underline">
              Open Energy Monitoring →
            </Link>
          </p>
        </div>
      </div>

      {/* Blocks Overview */}
      <section className="rounded-lg border border-[#D4E2CF] bg-white p-4">
        <div className="gsv-section-head -mx-4 -mt-4 flex flex-wrap items-center justify-between gap-2 rounded-t-[7px] px-4 py-3">
          <div>
            <h2 className="gsv-heading">
              Blocks Overview ({blocks.length} {blocks.length === 1 ? 'Block' : 'Blocks'} · {totalTanks} Tanks)
            </h2>
            <p className="text-[11px] text-[#5E6D66]">
              Add apartment blocks and click any block to inspect its SCADA tanks and valves
            </p>
          </div>
          <div className="flex items-center gap-2">
            <Button size="sm" variant="secondary" onClick={() => setAddBlockOpen(true)}>
              <Plus className="h-3.5 w-3.5 text-[#4E9B2A]" />
              Add Block
            </Button>
            {blocks.length > 0 && (
              <Link
                to="/operations"
                className="inline-flex items-center gap-1 text-xs font-medium text-[#4E9B2A] hover:underline"
              >
                Live SCADA <ArrowRight className="h-3.5 w-3.5" />
              </Link>
            )}
          </div>
        </div>

        {blocks.length === 0 ? (
          <div className="mt-3 rounded-md border border-dashed border-[#C8DFBD] bg-[#FAFBF9] px-4 py-8 text-center">
            <Building2 className="mx-auto h-6 w-6 text-[#4E9B2A]" />
            <p className="mt-2 text-xs font-semibold text-[#26343A]">No blocks added yet</p>
            <p className="mt-0.5 text-[11px] text-[#74817B]">
              Start cleanly by adding your first apartment block (Sump + Roof tanks).
            </p>
            <div className="mt-3">
              <Button size="sm" variant="primary" onClick={() => setAddBlockOpen(true)}>
                <Plus className="h-3.5 w-3.5" />
                Add First Block
              </Button>
            </div>
          </div>
        ) : (
          <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
            {blocks.map((blk) => {
              const blockTotalL = blk.destinationTank.floorUsers.reduce(
                (acc, h) => acc + h.dailyLiters,
                0
              );
              return (
                <div
                  key={blk.systemId}
                  className="group relative rounded-md border border-[#E3E9E4] bg-[#FAFBF9] p-3 transition-colors hover:border-[#4E9B2A] hover:bg-white"
                >
                  <Link
                    to="/operations"
                    onClick={() => setSelectedSystemId(blk.systemId)}
                    className="block"
                  >
                    <div className="flex items-center justify-between gap-1">
                      <span className="truncate text-xs font-semibold text-[#26343A]">
                        {blk.blockCode}
                      </span>
                      <Badge tone={blk.pumpState === 'RUNNING' ? 'green' : 'neutral'} dot>
                        {blk.pumpState === 'RUNNING' ? 'RUN' : 'IDLE'}
                      </Badge>
                    </div>
                    <p className="mt-2 font-mono text-[11px] text-[#26343A]">
                      Sump {blk.sourceTank.levelPercent.toFixed(0)}% · Roof{' '}
                      {blk.destinationTank.levelPercent.toFixed(0)}%
                    </p>
                    <p className="mt-1 font-mono text-[10.5px] text-[#74817B]">
                      {blk.destinationTank.floorUsers.length} houses · {Math.round(blockTotalL).toLocaleString()} L · {blk.motorPowerKw.toFixed(2)} kW
                    </p>
                  </Link>
                  <button
                    type="button"
                    onClick={() => void deleteBlock(blk.systemId)}
                    title={`Remove ${blk.blockCode}`}
                    className="mt-2 inline-flex items-center gap-1 text-[10px] text-[#74817B] hover:text-[#C82820]"
                  >
                    <Trash2 className="h-3 w-3" /> Remove
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Water Consumption by House */}
      <section className="rounded-lg border border-[#D4E2CF] bg-white p-4">
        <div className="gsv-section-head -mx-4 -mt-4 mb-3 flex flex-wrap items-center justify-between gap-3 rounded-t-[7px] px-4 py-3">
          <div>
            <h2 className="gsv-heading">
              Total Water Consumption by House{usageBlock ? ` (${usageBlock.blockCode})` : ''}
            </h2>
            <p className="text-[11px] text-[#5E6D66]">
              Per-house cumulative liters, live flow rate, and quota cutoffs
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {blocks.length > 0 && (
              <>
                <div className="inline-flex rounded-md border border-[#E3E9E4] bg-[#F6F8F6] p-0.5">
                  {blocks.map((blk) => (
                    <button
                      key={blk.systemId}
                      type="button"
                      onClick={() => setUsageBlockId(blk.systemId)}
                      className={`rounded px-2.5 py-1 text-[11px] font-medium transition-colors ${
                        usageBlock?.systemId === blk.systemId
                          ? 'bg-white text-[#26343A] shadow-xs font-semibold'
                          : 'text-[#74817B] hover:text-[#26343A]'
                      }`}
                    >
                      {blk.blockCode}
                    </button>
                  ))}
                </div>
                <Button size="sm" variant="secondary" onClick={() => setAddHouseOpen(true)}>
                  <Plus className="h-3.5 w-3.5 text-[#4E9B2A]" />
                  Add House
                </Button>
                <Link
                  to="/water-usage"
                  className="inline-flex items-center gap-1 text-xs font-medium text-[#4E9B2A] hover:underline"
                >
                  All Houses ({totalHouses}) <ArrowRight className="h-3.5 w-3.5" />
                </Link>
              </>
            )}
          </div>
        </div>

        {!usageBlock || usageBlock.destinationTank.floorUsers.length === 0 ? (
          <div className="rounded-md border border-dashed border-[#DCE3DD] bg-[#FAFBF9] px-4 py-6 text-center text-xs text-[#74817B]">
            {!usageBlock
              ? 'Add a block first, then add houses to monitor water consumption.'
              : `No houses connected to ${usageBlock.blockCode} yet.`}
            {usageBlock && (
              <div className="mt-2.5">
                <Button size="sm" variant="secondary" onClick={() => setAddHouseOpen(true)}>
                  <Plus className="h-3.5 w-3.5 text-[#4E9B2A]" />
                  Add House to {usageBlock.blockCode}
                </Button>
              </div>
            )}
          </div>
        ) : (
          <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
            {usageBlock.destinationTank.floorUsers.map((house) => (
              <div
                key={house.id}
                className={`rounded-md border p-3 ${
                  house.cutoffActive
                    ? 'border-[#F3C4C1] bg-[#FDECEA]/50'
                    : house.assignedLimitLiters !== null
                      ? 'border-[#F0CFC0] bg-[#FCEFE8]/50'
                      : 'border-[#E3E9E4] bg-[#FAFBF9]'
                }`}
              >
                <div className="flex items-center justify-between gap-1">
                  <span className="text-xs font-semibold text-[#26343A]">{house.userName}</span>
                  {house.floorLabel && (
                    <span className="font-mono text-[10px] text-[#74817B]">{house.floorLabel}</span>
                  )}
                </div>
                <p className="mt-2 font-mono text-lg font-semibold tabular-nums text-[#26343A]">
                  {house.dailyLiters.toFixed(1)}{' '}
                  <span className="text-xs font-normal text-[#74817B]">L</span>
                </p>
                <p className="mt-1 font-mono text-[10.5px] text-[#55625C]">
                  {house.cutoffActive
                    ? 'CUTOFF · 0 L/min'
                    : `${house.flowRateLpm.toFixed(1)} L/min · Win ${house.shortWindowLiters.toFixed(0)}/${house.shortWindowLimitLiters} L`}
                </p>
                <div className="mt-2">
                  {house.cutoffActive ? (
                    <Badge tone="red" dot>
                      LIMIT REACHED
                    </Badge>
                  ) : house.assignedLimitLiters !== null ? (
                    <Badge tone="orange">Cap {house.assignedLimitLiters} L</Badge>
                  ) : (
                    <Badge tone="green">Normal</Badge>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Main 2-column WLC Summary */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <div className="space-y-6 lg:col-span-7">
          <section className="rounded-lg border border-[#D4E2CF] bg-white">
            <div className="gsv-section-head flex items-center justify-between rounded-t-[7px] px-4 py-3">
              <div>
                <h2 className="gsv-heading">
                  Scheduled Valve Control{activeScadaSystem ? ` (${activeScadaSystem.blockCode})` : ''}
                </h2>
                <p className="text-[11px] text-[#5E6D66]">
                  VLV-101, VLV-102, VLV-103 schedules &amp; combined WLC relay interlock
                </p>
              </div>
              <Link
                to="/schedules"
                className="inline-flex items-center gap-1 text-xs font-medium text-[#4E9B2A] hover:underline"
              >
                Edit schedules <ArrowRight className="h-3.5 w-3.5" />
              </Link>
            </div>
            {!activeScadaSystem ? (
              <div className="px-4 py-6 text-center text-xs text-[#74817B]">
                Add a block to configure valve schedules and pump interlocks.
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-3 p-4 sm:grid-cols-3">
                {[
                  {
                    tag: 'VLV-101 Suction',
                    state: activeScadaSystem.suctionValveState,
                    rule: vs?.suction,
                  },
                  {
                    tag: 'VLV-102 Transfer',
                    state: activeScadaSystem.dischargeValveState,
                    rule: vs?.discharge,
                  },
                  {
                    tag: 'VLV-103 Supply',
                    state: activeScadaSystem.outletValveState,
                    rule: vs?.outlet,
                  },
                ].map((v) => (
                  <div
                    key={v.tag}
                    className="rounded-md border border-[#E3E9E4] bg-[#FAFBF9] p-3 text-xs"
                  >
                    <div className="flex items-center justify-between gap-1">
                      <span className="font-mono font-semibold text-[#26343A]">{v.tag}</span>
                      <Badge tone={v.state === 'OPEN' ? 'green' : 'red'} dot>
                        {v.state}
                      </Badge>
                    </div>
                    <p className="mt-1.5 font-mono text-[10.5px] text-[#74817B]">
                      {v.rule?.enabled
                        ? `Scheduled ${v.rule.openTime}–${v.rule.closeTime}`
                        : 'Manual / WLC Direct'}
                    </p>
                  </div>
                ))}
              </div>
            )}
          </section>

          <section className="rounded-lg border border-[#D4E2CF] bg-white">
            <div className="gsv-section-head flex items-center justify-between rounded-t-[7px] px-4 py-3">
              <div>
                <h2 className="gsv-heading">Controller &amp; Hardware Inventory</h2>
                <p className="text-[11px] text-[#5E6D66]">
                  Configured ESP32 Nodes &amp; Dual-Tank Skids
                </p>
              </div>
              <Link
                to="/equipment"
                className="inline-flex items-center gap-1 text-xs font-medium text-[#4E9B2A] hover:underline"
              >
                All equipment <ArrowRight className="h-3.5 w-3.5" />
              </Link>
            </div>
            {favoriteEquipment.length === 0 ? (
              <div className="px-4 py-6 text-center text-xs text-[#74817B]">
                No hardware nodes registered yet. Nodes appear here automatically as you add blocks.
              </div>
            ) : (
              <div className="divide-y divide-[#EEF2EE]">
                {favoriteEquipment.map((item) => (
                  <Link
                    key={item.id}
                    to={`/equipment/${item.id}`}
                    className="flex items-center justify-between gap-3 px-4 py-3 transition-colors hover:bg-[#FAFBF9]"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-xs font-semibold text-[#26343A]">
                          {item.id}
                        </span>
                        <span className="truncate text-sm font-medium text-[#26343A]">
                          {item.name}
                        </span>
                      </div>
                      <p className="mt-0.5 text-xs text-[#74817B]">
                        {item.type} · {item.location}
                      </p>
                    </div>
                    <div className="flex items-center gap-3 shrink-0">
                      <Badge tone={item.status === 'Operational' ? 'green' : 'neutral'} dot>
                        {item.status}
                      </Badge>
                      <ArrowRight className="h-3.5 w-3.5 text-[#9AA69F]" />
                    </div>
                  </Link>
                ))}
              </div>
            )}
          </section>
        </div>

        {/* Right column: Alerts + Recent Activity */}
        <div className="space-y-6 lg:col-span-5">
          <section className="rounded-lg border border-[#D4E2CF] bg-white">
            <div className="gsv-section-head flex items-center justify-between rounded-t-[7px] px-4 py-3">
              <div className="flex items-center gap-2">
                <Bell className="h-4 w-4 text-[#D1602D]" />
                <h2 className="gsv-heading">Active Alerts Preview</h2>
              </div>
              <Link
                to="/alerts"
                className="inline-flex items-center gap-1 text-xs font-medium text-[#4E9B2A] hover:underline"
              >
                Manage alerts <ArrowRight className="h-3.5 w-3.5" />
              </Link>
            </div>
            <div className="divide-y divide-[#EEF2EE]">
              {activeAlarms.length === 0 ? (
                <div className="px-4 py-6 text-center text-xs text-[#74817B]">
                  No active alerts. Alerts only trigger on excess short-period usage or Admin overrides.
                </div>
              ) : (
                activeAlarms.slice(0, 4).map((alarm) => (
                  <div key={alarm.id} className="flex items-start justify-between gap-3 px-4 py-3">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <Badge tone={alarm.severity === 'Critical' ? 'red' : 'orange'}>
                          {alarm.severity}
                        </Badge>
                        <span className="font-mono text-xs font-semibold text-[#26343A]">
                          {alarm.equipmentId}
                        </span>
                      </div>
                      <p className="mt-1 text-xs text-[#26343A]">{alarm.description}</p>
                    </div>
                    <span className="shrink-0 font-mono text-[11px] text-[#74817B]">
                      {alarm.timestamp}
                    </span>
                  </div>
                ))
              )}
            </div>
          </section>

          <section className="rounded-lg border border-[#D4E2CF] bg-white">
            <div className="gsv-section-head rounded-t-[7px] px-4 py-3">
              <h2 className="gsv-heading">Recent Controller Activity</h2>
              <p className="text-[11px] text-[#5E6D66]">Operator &amp; hardware event log</p>
            </div>
            <div className="divide-y divide-[#EEF2EE]">
              {activities.length === 0 ? (
                <div className="px-4 py-6 text-center text-xs text-[#74817B]">
                  No controller activity recorded yet.
                </div>
              ) : (
                activities.slice(0, 6).map((act) => (
                  <div key={act.id} className="flex items-start justify-between gap-3 px-4 py-2.5">
                    <div className="min-w-0">
                      <p className="text-xs text-[#26343A]">
                        <span className="font-medium">{act.actor}</span>{' '}
                        <span className="text-[#55625C]">{act.action}</span>
                      </p>
                      <p className="mt-0.5 truncate font-mono text-[11px] text-[#74817B]">
                        {act.target}
                      </p>
                    </div>
                    <span className="shrink-0 font-mono text-[10.5px] tabular-nums text-[#74817B]">
                      {act.timestamp}
                    </span>
                  </div>
                ))
              )}
            </div>
          </section>
        </div>
      </div>

      <AddBlockModal open={addBlockOpen} onClose={() => setAddBlockOpen(false)} />
      <AddHouseModal
        open={addHouseOpen}
        onClose={() => setAddHouseOpen(false)}
        defaultSystemId={usageBlock?.systemId}
      />
    </div>
  );
};
