import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Activity,
  ArrowRight,
  Bell,
  CheckCircle2,
  Clock,
  Cpu,
  Droplets,
  ShieldAlert,
} from 'lucide-react';
import { useApp } from '../app/AppContext';
import { Badge } from '../components/ui/Badge';
import { Button } from '../components/ui/Button';
import { DemoModeBanner } from '../components/ui/DemoModeBanner';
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
  } = useApp();

  const blocks = Object.values(scadaSystems);
  const [usageBlockId, setUsageBlockId] = useState<string>(activeScadaSystem.systemId);
  const usageBlock = scadaSystems[usageBlockId] ?? activeScadaSystem;

  const totalTanks = blocks.length * 2;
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

  const vs = activeScadaSystem.autoControl.valveSchedules;

  return (
    <div className="space-y-6">
      <DemoModeBanner />
      <HomeExtensionNav />

      {/* Header & Primary Action */}
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-[#E3E9E4] pb-5">
        <div>
          <p className="text-xs font-medium text-[#74817B]">
            {selectedFacility.name} · {userTier} Access
          </p>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight text-[#26343A]">
            {greeting}, {currentUser?.username ?? currentUser?.operatorId ?? 'User'}
          </h1>
          <p className="mt-1 text-sm text-[#74817B]">
            Real-time deterministic monitoring active ({activeScadaSystem.supplyVoltageVolts} V ·{' '}
            {activeScadaSystem.motorCurrentAmps.toFixed(1)} A ·{' '}
            <span className="font-medium text-[#26343A]">
              {activeScadaSystem.motorPowerKw.toFixed(2)} kW
            </span>
            ).
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <Link to="/water-usage">
            <Button variant="secondary">
              <Droplets className="h-4 w-4 text-[#4E9B2A]" />
              House Quotas
            </Button>
          </Link>
          <Link to="/schedules">
            <Button variant="secondary">
              <Clock className="h-4 w-4 text-[#55625C]" />
              Valve Schedules
            </Button>
          </Link>
          <Link to="/operations">
            <Button variant="primary">
              <Activity className="h-4 w-4" />
              Open Live SCADA
            </Button>
          </Link>
        </div>
      </div>

      {/* 4 Measured Complex KPIs */}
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
            25 houses · {operationalCount}/{equipment.length} assets nominal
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
            {cutoffHousesCount > 0
              ? `${cutoffHousesCount} house cutoff active`
              : 'All 25 houses within quota'}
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
            Excess short-window draw &amp; Admin overrides only
          </p>
        </div>

        <div className="rounded-lg border border-[#E3E9E4] border-t-2 border-t-[#D1602D] bg-white p-4">
          <div className="flex items-center justify-between text-xs text-[#74817B]">
            <span>Today&apos;s Energy (5 Blocks)</span>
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

      {/* 5 Apartment Blocks Overview */}
      <section className="rounded-lg border border-[#E3E9E4] bg-white p-4">
        <div className="flex items-center justify-between border-b border-[#EEF2EE] pb-3">
          <div>
            <h2 className="text-sm font-semibold text-[#26343A]">
              Apartment Blocks Overview (5 Blocks · 10 Tanks)
            </h2>
            <p className="text-[11px] text-[#74817B]">
              Click any block to open its live SCADA valves, motor relay, and floor pipes
            </p>
          </div>
          <Link
            to="/operations"
            className="inline-flex items-center gap-1 text-xs font-medium text-[#4E9B2A] hover:underline"
          >
            Live SCADA <ArrowRight className="h-3.5 w-3.5" />
          </Link>
        </div>
        <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
          {blocks.map((blk) => {
            const blockTotalL = blk.destinationTank.floorUsers.reduce(
              (acc, h) => acc + h.dailyLiters,
              0
            );
            return (
              <Link
                key={blk.systemId}
                to="/operations"
                onClick={() => setSelectedSystemId(blk.systemId)}
                className="rounded-md border border-[#E3E9E4] bg-[#FAFBF9] p-3 transition-colors hover:border-[#4E9B2A] hover:bg-white"
              >
                <div className="flex items-center justify-between gap-1">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span className="truncate text-xs font-semibold text-[#26343A]">
                      {blk.blockCode} Block
                    </span>
                    {blk.systemId === 'BLK-CENTRAL' && (
                      <span className="rounded bg-[#FCEFE8] px-1 py-0.5 font-mono text-[8.5px] font-bold text-[#D1602D]">
                        HW RIG
                      </span>
                    )}
                  </div>
                  <Badge tone={blk.pumpState === 'RUNNING' ? 'green' : 'neutral'} dot>
                    {blk.pumpState === 'RUNNING' ? 'RUN' : 'IDLE'}
                  </Badge>
                </div>
                <p className="mt-2 font-mono text-[11px] text-[#26343A]">
                  Sump {blk.sourceTank.levelPercent.toFixed(0)}% · Roof{' '}
                  {blk.destinationTank.levelPercent.toFixed(0)}%
                </p>
                <p className="mt-1 font-mono text-[10.5px] text-[#74817B]">
                  {Math.round(blockTotalL).toLocaleString()} L used · {blk.motorPowerKw.toFixed(2)} kW
                </p>
              </Link>
            );
          })}
        </div>
      </section>

      {/* Home Section: Total Water Consumption of Each House by Block */}
      <section className="rounded-lg border border-[#E3E9E4] bg-white p-4">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#EEF2EE] pb-3">
          <div>
            <h2 className="text-sm font-semibold text-[#26343A]">
              Total Water Consumption by House ({usageBlock.blockCode} Block)
            </h2>
            <p className="text-[11px] text-[#74817B]">
              Per-house cumulative liters, live flow rate, short-window usage, and quota cutoffs
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex rounded-md border border-[#E3E9E4] bg-[#F6F8F6] p-0.5">
              {blocks.map((blk) => (
                <button
                  key={blk.systemId}
                  type="button"
                  onClick={() => setUsageBlockId(blk.systemId)}
                  className={`rounded px-2.5 py-1 text-[11px] font-medium transition-colors ${
                    usageBlock.systemId === blk.systemId
                      ? 'bg-white text-[#26343A] shadow-xs font-semibold'
                      : 'text-[#74817B] hover:text-[#26343A]'
                  }`}
                >
                  {blk.blockCode}
                </button>
              ))}
            </div>
            <Link
              to="/water-usage"
              className="inline-flex items-center gap-1 text-xs font-medium text-[#4E9B2A] hover:underline"
            >
              All 25 Houses <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </div>
        </div>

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
                <span className="font-mono text-[10px] text-[#74817B]">{house.floorLabel}</span>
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
      </section>

      {/* Main 2-column WLC Summary */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Left column: Scheduled Valves + Primary WLC Hardware */}
        <div className="space-y-6 lg:col-span-7">
          <section className="rounded-lg border border-[#E3E9E4] bg-white">
            <div className="flex items-center justify-between border-b border-[#E3E9E4] px-4 py-3">
              <div>
                <h2 className="text-sm font-semibold text-[#26343A]">
                  Scheduled Valve Control ({activeScadaSystem.blockCode} Block)
                </h2>
                <p className="text-[11px] text-[#74817B]">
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
          </section>

          <section className="rounded-lg border border-[#E3E9E4] bg-white">
            <div className="flex items-center justify-between border-b border-[#E3E9E4] px-4 py-3">
              <div>
                <h2 className="text-sm font-semibold text-[#26343A]">
                  Controller &amp; Hardware Inventory
                </h2>
                <p className="text-[11px] text-[#74817B]">
                  ESP32 Central Testbed &amp; Apartment Dual-Tank Skids
                </p>
              </div>
              <Link
                to="/equipment"
                className="inline-flex items-center gap-1 text-xs font-medium text-[#4E9B2A] hover:underline"
              >
                All equipment <ArrowRight className="h-3.5 w-3.5" />
              </Link>
            </div>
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
                    <Badge tone={item.status === 'Operational' ? 'green' : 'orange'} dot>
                      {item.status}
                    </Badge>
                    <ArrowRight className="h-3.5 w-3.5 text-[#9AA69F]" />
                  </div>
                </Link>
              ))}
            </div>
          </section>
        </div>

        {/* Right column: Real Alerts + Recent Activity */}
        <div className="space-y-6 lg:col-span-5">
          <section className="rounded-lg border border-[#E3E9E4] bg-white">
            <div className="flex items-center justify-between border-b border-[#E3E9E4] px-4 py-3">
              <div className="flex items-center gap-2">
                <Bell className="h-4 w-4 text-[#D1602D]" />
                <h2 className="text-sm font-semibold text-[#26343A]">Active Alerts Preview</h2>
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
                  No active alerts. Alerts trigger only on excess short-period house water usage or
                  when a Normal User changes an Admin/Manager setting.
                </div>
              ) : (
                activeAlarms.slice(0, 4).map((alarm) => (
                  <div
                    key={alarm.id}
                    className="flex items-start justify-between gap-3 px-4 py-3"
                  >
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

          <section className="rounded-lg border border-[#E3E9E4] bg-white">
            <div className="border-b border-[#E3E9E4] px-4 py-3">
              <h2 className="text-sm font-semibold text-[#26343A]">Recent Controller Activity</h2>
              <p className="text-[11px] text-[#74817B]">Live operator &amp; WLC system log</p>
            </div>
            <div className="divide-y divide-[#EEF2EE]">
              {activities.slice(0, 6).map((act) => (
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
              ))}
            </div>
          </section>
        </div>
      </div>
    </div>
  );
};
