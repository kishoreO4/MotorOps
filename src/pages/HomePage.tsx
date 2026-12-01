import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Activity,
  ArrowRight,
  Bell,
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

function getGreeting(): string {
  const hour = new Date().getHours();
  return hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';
}

export const HomePage: React.FC = () => {
  const {
    currentUser,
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

  const [greeting] = React.useState(getGreeting);

  const activeAlarms = alarms.filter((a) => a.status === 'Active');
  const favoriteEquipment = equipment.filter((e) => e.favorite);
  const vs = activeScadaSystem?.autoControl.valveSchedules;

  return (
    <div className="space-y-5">
      <PageHeader
        title={`${greeting}, ${currentUser?.username ?? currentUser?.operatorId ?? 'User'}`}
        infoTitle="MotorOps Complex Overview"
        infoText="Add apartment blocks and connect houses to monitor real-time tank levels, water usage, quotas, valves, and motor energy."
        right={
          <Link to="/operations">
            <Button variant="secondary" size="sm">
              <Activity className="h-3.5 w-3.5 text-[#2D6E15]" />
              Live SCADA
            </Button>
          </Link>
        }
      />

      {/* 4 Minimal KPIs */}
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <div className="rounded-lg border border-[#B7D6AA] border-t-[3px] border-t-[#367B1B] bg-white p-4 shadow-[0_1px_3px_rgba(38,52,58,0.04)]">
          <div className="flex items-center justify-between text-xs font-medium text-[#5E6D66]">
            <span>Blocks &amp; Tanks</span>
            <CheckCircle2 className="h-4 w-4 text-[#4E9B2A]" />
          </div>
          <p className="mt-2 font-mono text-2xl font-bold tabular-nums text-[#16241B]">
            {blocks.length} <span className="text-xs font-medium text-[#74817B]">Blk</span> ·{' '}
            {totalTanks} <span className="text-xs font-medium text-[#74817B]">Tnk</span>
          </p>
        </div>

        <div className="rounded-lg border border-[#B7D6AA] border-t-[3px] border-t-[#4E9B2A] bg-white p-4 shadow-[0_1px_3px_rgba(38,52,58,0.04)]">
          <div className="flex items-center justify-between text-xs font-medium text-[#5E6D66]">
            <span>Water Used</span>
            <Droplets className="h-4 w-4 text-[#4E9B2A]" />
          </div>
          <p className="mt-2 font-mono text-2xl font-bold tabular-nums text-[#16241B]">
            {Math.round(totalWaterConsumedL).toLocaleString()}{' '}
            <span className="text-xs font-medium text-[#74817B]">L</span>
          </p>
        </div>

        <div className="rounded-lg border border-[#B7D6AA] border-t-[3px] border-t-[#C82820] bg-white p-4 shadow-[0_1px_3px_rgba(38,52,58,0.04)]">
          <div className="flex items-center justify-between text-xs font-medium text-[#5E6D66]">
            <span>Active Alerts</span>
            <ShieldAlert className="h-4 w-4 text-[#C82820]" />
          </div>
          <p className="mt-2 font-mono text-2xl font-bold tabular-nums text-[#16241B]">
            {activeAlarms.length}
          </p>
        </div>

        <div className="rounded-lg border border-[#B7D6AA] border-t-[3px] border-t-[#D1602D] bg-white p-4 shadow-[0_1px_3px_rgba(38,52,58,0.04)]">
          <div className="flex items-center justify-between text-xs font-medium text-[#5E6D66]">
            <span>Today&apos;s Energy</span>
            <Cpu className="h-4 w-4 text-[#D1602D]" />
          </div>
          <p className="mt-2 font-mono text-2xl font-bold tabular-nums text-[#16241B]">
            {totalDailyKwh.toFixed(1)}{' '}
            <span className="text-xs font-medium text-[#74817B]">kWh</span>
          </p>
        </div>
      </div>

      {/* Blocks Overview */}
      <section className="rounded-lg border border-[#B7D6AA] bg-white p-4">
        <div className="gsv-section-head -mx-4 -mt-4 flex flex-wrap items-center justify-between gap-2 rounded-t-[7px] px-4 py-3">
          <h2 className="gsv-heading">
            Blocks ({blocks.length})
          </h2>
          <Button size="sm" variant="primary" onClick={() => setAddBlockOpen(true)}>
            <Plus className="h-3.5 w-3.5" />
            Add Block
          </Button>
        </div>

        {blocks.length === 0 ? (
          <p className="py-5 text-center text-xs text-[#6B7872]">
            No blocks added yet.
          </p>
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
                  className="rounded-md border border-[#DCE8D6] bg-[#FAFBF9] p-3 transition-colors hover:border-[#4E9B2A] hover:bg-white"
                >
                  <Link
                    to="/operations"
                    onClick={() => setSelectedSystemId(blk.systemId)}
                    className="block"
                  >
                    <div className="flex items-center justify-between gap-1">
                      <span className="truncate text-xs font-bold text-[#16241B]">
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
                      {blk.destinationTank.floorUsers.length} houses · {Math.round(blockTotalL).toLocaleString()} L
                    </p>
                  </Link>
                  <button
                    type="button"
                    onClick={() => void deleteBlock(blk.systemId)}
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

      {/* House Consumption */}
      <section className="rounded-lg border border-[#B7D6AA] bg-white p-4">
        <div className="gsv-section-head -mx-4 -mt-4 mb-3 flex flex-wrap items-center justify-between gap-2 rounded-t-[7px] px-4 py-3">
          <h2 className="gsv-heading">
            Houses{usageBlock ? ` · ${usageBlock.blockCode}` : ''} ({totalHouses})
          </h2>
          {blocks.length > 0 && (
            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex rounded-md border border-[#C8DFBD] bg-white/80 p-0.5">
                {blocks.map((blk) => (
                  <button
                    key={blk.systemId}
                    type="button"
                    onClick={() => setUsageBlockId(blk.systemId)}
                    className={`rounded px-2 py-1 text-[11px] font-medium transition-colors ${
                      usageBlock?.systemId === blk.systemId
                        ? 'bg-[#367B1B] text-white font-semibold'
                        : 'text-[#55625C] hover:text-[#16241B]'
                    }`}
                  >
                    {blk.blockCode}
                  </button>
                ))}
              </div>
              <Button size="sm" variant="primary" onClick={() => setAddHouseOpen(true)}>
                <Plus className="h-3.5 w-3.5" />
                Add House
              </Button>
            </div>
          )}
        </div>

        {!usageBlock || usageBlock.destinationTank.floorUsers.length === 0 ? (
          <p className="py-4 text-center text-xs text-[#6B7872]">
            {!usageBlock ? 'Add a block to connect houses.' : `No houses added to ${usageBlock.blockCode}.`}
          </p>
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
                      : 'border-[#DCE8D6] bg-[#FAFBF9]'
                }`}
              >
                <div className="flex items-center justify-between gap-1">
                  <span className="text-xs font-bold text-[#16241B]">{house.userName}</span>
                  {house.floorLabel && (
                    <span className="font-mono text-[10px] text-[#74817B]">{house.floorLabel}</span>
                  )}
                </div>
                <p className="mt-1.5 font-mono text-lg font-bold tabular-nums text-[#16241B]">
                  {house.dailyLiters.toFixed(1)}{' '}
                  <span className="text-xs font-normal text-[#74817B]">L</span>
                </p>
                <div className="mt-1.5">
                  {house.cutoffActive ? (
                    <Badge tone="red" dot>
                      CUTOFF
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
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        <div className="space-y-5 lg:col-span-7">
          <section className="rounded-lg border border-[#B7D6AA] bg-white">
            <div className="gsv-section-head flex items-center justify-between rounded-t-[7px] px-4 py-3">
              <h2 className="gsv-heading">
                Scheduled Valves{activeScadaSystem ? ` · ${activeScadaSystem.blockCode}` : ''}
              </h2>
              <Link
                to="/schedules"
                className="inline-flex items-center gap-1 text-xs font-semibold text-[#2D6E15] hover:underline"
              >
                Schedules <ArrowRight className="h-3.5 w-3.5" />
              </Link>
            </div>
            {!activeScadaSystem ? (
              <p className="px-4 py-5 text-center text-xs text-[#6B7872]">No blocks configured.</p>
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
                    className="rounded-md border border-[#DCE8D6] bg-[#FAFBF9] p-3 text-xs"
                  >
                    <div className="flex items-center justify-between gap-1">
                      <span className="font-mono font-semibold text-[#26343A]">{v.tag}</span>
                      <Badge tone={v.state === 'OPEN' ? 'green' : 'red'} dot>
                        {v.state}
                      </Badge>
                    </div>
                    <p className="mt-1 font-mono text-[10.5px] text-[#74817B]">
                      {v.rule?.enabled ? `${v.rule.openTime}–${v.rule.closeTime}` : 'Manual'}
                    </p>
                  </div>
                ))}
              </div>
            )}
          </section>

          <section className="rounded-lg border border-[#B7D6AA] bg-white">
            <div className="gsv-section-head flex items-center justify-between rounded-t-[7px] px-4 py-3">
              <h2 className="gsv-heading">Hardware Inventory</h2>
              <Link
                to="/equipment"
                className="inline-flex items-center gap-1 text-xs font-semibold text-[#2D6E15] hover:underline"
              >
                All <ArrowRight className="h-3.5 w-3.5" />
              </Link>
            </div>
            {favoriteEquipment.length === 0 ? (
              <p className="px-4 py-5 text-center text-xs text-[#6B7872]">
                No hardware registered.
              </p>
            ) : (
              <div className="divide-y divide-[#EEF2EE]">
                {favoriteEquipment.map((item) => (
                  <Link
                    key={item.id}
                    to={`/equipment/${item.id}`}
                    className="flex items-center justify-between gap-3 px-4 py-3 transition-colors hover:bg-[#FAFBF9]"
                  >
                    <div className="min-w-0">
                      <span className="truncate text-sm font-medium text-[#16241B]">
                        {item.name}
                      </span>
                      <p className="text-xs text-[#74817B]">
                        {item.type} · {item.location}
                      </p>
                    </div>
                    <Badge tone={item.status === 'Operational' ? 'green' : 'neutral'} dot>
                      {item.status}
                    </Badge>
                  </Link>
                ))}
              </div>
            )}
          </section>
        </div>

        {/* Right column: Alerts + Activity */}
        <div className="space-y-5 lg:col-span-5">
          <section className="rounded-lg border border-[#B7D6AA] bg-white">
            <div className="gsv-section-head flex items-center justify-between rounded-t-[7px] px-4 py-3">
              <div className="flex items-center gap-2">
                <Bell className="h-4 w-4 text-[#D1602D]" />
                <h2 className="gsv-heading">Alerts</h2>
              </div>
              <Link
                to="/alerts"
                className="inline-flex items-center gap-1 text-xs font-semibold text-[#2D6E15] hover:underline"
              >
                View all <ArrowRight className="h-3.5 w-3.5" />
              </Link>
            </div>
            <div className="divide-y divide-[#EEF2EE]">
              {activeAlarms.length === 0 ? (
                <p className="px-4 py-5 text-center text-xs text-[#6B7872]">No active alerts.</p>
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

          <section className="rounded-lg border border-[#B7D6AA] bg-white">
            <div className="gsv-section-head rounded-t-[7px] px-4 py-3">
              <h2 className="gsv-heading">Recent Activity</h2>
            </div>
            <div className="divide-y divide-[#EEF2EE]">
              {activities.length === 0 ? (
                <p className="px-4 py-5 text-center text-xs text-[#6B7872]">No recent activity.</p>
              ) : (
                activities.slice(0, 5).map((act) => (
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
