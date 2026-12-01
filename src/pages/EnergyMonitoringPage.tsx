import React from 'react';
import { Link } from 'react-router-dom';
import {
  Activity,
  ArrowRight,
  Clock,
  Flame,
  Gauge,
  Zap,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { useApp } from '../app/AppContext';
import { Badge } from '../components/ui/Badge';
import { InfoTip } from '../components/ui/InfoTip';
import { PageHeader } from '../components/ui/PageHeader';

export const EnergyMonitoringPage: React.FC = () => {
  const { scadaSystems, setSelectedSystemId } = useApp();
  const blocks = Object.values(scadaSystems);

  const totalLiveKw = blocks.reduce((acc, b) => acc + b.motorPowerKw, 0);
  const totalDailyKwh = blocks.reduce((acc, b) => acc + (b.energy?.dailyEnergyKwh ?? 0), 0);
  const totalMonthlyKwh = blocks.reduce((acc, b) => acc + (b.energy?.monthlyEnergyKwh ?? 0), 0);
  const totalMonthlyCost = blocks.reduce(
    (acc, b) => acc + (b.energy?.estimatedMonthlyCostInr ?? 0),
    0
  );

  const chartData = blocks.map((b) => ({
    block: `Block ${b.blockCode}`,
    dailyKwh: Number((b.energy?.dailyEnergyKwh ?? 0).toFixed(2)),
    liveKw: Number(b.motorPowerKw.toFixed(2)),
  }));

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow="Power & Billing"
        title="Energy Monitoring"
        subtitle={`Real-time load & kWh across ${blocks.length} ${blocks.length === 1 ? 'block' : 'blocks'} (${blocks.length * 2} tanks).`}
        infoTitle="Power & Cost Calculations"
        infoText="Active Power = √3 × Voltage × Current × PF / 1000. Daily energy integrates runtime kWh from live hardware telemetry and estimates billing @ ₹8.50 / kWh."
        right={
          <Badge tone="green" dot>
            {blocks.filter((b) => b.pumpState === 'RUNNING').length} / {blocks.length} Motors Running
          </Badge>
        }
      />

      {/* Complex-wide Energy KPIs */}
      <div className="grid grid-cols-2 gap-2.5 sm:gap-4 lg:grid-cols-4">
        <div className="rounded-lg border border-[#E3E9E4] border-t-2 border-t-[#4E9B2A] bg-white p-3 sm:p-4">
          <div className="flex items-center justify-between gap-1 text-[11px] sm:text-xs text-[#5E6D66]">
            <span className="flex items-center gap-1 font-medium">
              Live Load
              <InfoTip
                title="Total Live Load"
                content={`Combined kW across ${blocks.length} configured ${blocks.length === 1 ? 'block' : 'blocks'}.`}
              />
            </span>
            <Zap className="h-4 w-4 shrink-0 text-[#4E9B2A]" />
          </div>
          <p className="mt-1.5 font-mono text-xl sm:text-2xl font-semibold tabular-nums text-[#26343A]">
            {totalLiveKw.toFixed(2)}{' '}
            <span className="text-xs sm:text-sm font-normal text-[#74817B]">kW</span>
          </p>
        </div>

        <div className="rounded-lg border border-[#E3E9E4] border-t-2 border-t-[#D1602D] bg-white p-3 sm:p-4">
          <div className="flex items-center justify-between gap-1 text-[11px] sm:text-xs text-[#5E6D66]">
            <span className="flex items-center gap-1 font-medium">
              Today&apos;s Energy
              <InfoTip title="Today's Energy" content="Measured kWh while motors run." />
            </span>
            <Activity className="h-4 w-4 shrink-0 text-[#D1602D]" />
          </div>
          <p className="mt-1.5 font-mono text-xl sm:text-2xl font-semibold tabular-nums text-[#26343A]">
            {totalDailyKwh.toFixed(1)}{' '}
            <span className="text-xs sm:text-sm font-normal text-[#74817B]">kWh</span>
          </p>
        </div>

        <div className="rounded-lg border border-[#E3E9E4] border-t-2 border-t-[#4E9B2A] bg-white p-3 sm:p-4">
          <div className="flex items-center justify-between gap-1 text-[11px] sm:text-xs text-[#5E6D66]">
            <span className="flex items-center gap-1 font-medium">
              Monthly
              <InfoTip title="Monthly Energy" content="Billing cycle cumulative energy." />
            </span>
            <Gauge className="h-4 w-4 shrink-0 text-[#4E9B2A]" />
          </div>
          <p className="mt-1.5 font-mono text-xl sm:text-2xl font-semibold tabular-nums text-[#26343A]">
            {totalMonthlyKwh.toFixed(0)}{' '}
            <span className="text-xs sm:text-sm font-normal text-[#74817B]">kWh</span>
          </p>
        </div>

        <div className="rounded-lg border border-[#E3E9E4] border-t-2 border-t-[#C82820] bg-white p-3 sm:p-4">
          <div className="flex items-center justify-between gap-1 text-[11px] sm:text-xs text-[#5E6D66]">
            <span className="flex items-center gap-1 font-medium">
              Est. Cost
              <InfoTip title="Estimated Monthly Cost" content="Calculated @ ₹8.50 / kWh." />
            </span>
            <Flame className="h-4 w-4 shrink-0 text-[#C82820]" />
          </div>
          <p className="mt-1.5 font-mono text-xl sm:text-2xl font-semibold tabular-nums text-[#26343A]">
            ₹{totalMonthlyCost.toLocaleString()}
          </p>
        </div>
      </div>

      {/* Block Energy Bar Chart */}
      <section className="rounded-lg border border-[#D4E2CF] bg-white p-5">
        <div className="gsv-section-head -mx-5 -mt-5 mb-4 flex flex-wrap items-center justify-between gap-2 rounded-t-[7px] px-5 py-3.5">
          <div>
            <h2 className="gsv-heading">
              Daily Energy Consumption by Block (kWh)
            </h2>
            <p className="text-[11px] text-[#5E6D66]">
              Comparing configured pump loads
            </p>
          </div>
          <Badge tone={blocks.some((b) => b.dataSource === 'LIVE_HARDWARE') ? 'green' : 'neutral'}>
            {blocks.some((b) => b.dataSource === 'LIVE_HARDWARE') ? 'LIVE HARDWARE' : 'MEASURED'}
          </Badge>
        </div>

        <div style={{ width: '100%', height: 260 }}>
          <ResponsiveContainer>
            <BarChart data={chartData} margin={{ top: 8, right: 12, left: -12, bottom: 0 }}>
              <CartesianGrid stroke="#EEF2EE" vertical={false} />
              <XAxis
                dataKey="block"
                tick={{ fontSize: 11, fill: '#74817B' }}
                axisLine={{ stroke: '#E3E9E4' }}
                tickLine={false}
              />
              <YAxis
                tick={{ fontSize: 11, fill: '#74817B' }}
                axisLine={false}
                tickLine={false}
              />
              <Tooltip
                contentStyle={{
                  backgroundColor: '#FFFFFF',
                  borderColor: '#E3E9E4',
                  borderRadius: '6px',
                  fontSize: '12px',
                }}
              />
              <Bar dataKey="dailyKwh" name="Daily Energy (kWh)" fill="#4E9B2A" radius={[4, 4, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </section>

      {/* Per-Block Detailed Electrical & Energy Table */}
      <section className="overflow-hidden rounded-lg border border-[#D4E2CF] bg-white">
        <div className="gsv-section-head px-4 py-3">
          <h2 className="gsv-heading">
            Block-by-Block Electrical &amp; Energy Breakdown
          </h2>
        </div>
        <div className="divide-y divide-[#EEF2EE] md:hidden">
          {blocks.length === 0 ? (
            <div className="px-4 py-8 text-center text-xs text-[#74817B]">
              No blocks configured yet.
            </div>
          ) : (
            blocks.map((b) => (
              <div key={`m-${b.systemId}`} className="p-3 space-y-2 text-xs">
                <div className="flex items-center justify-between">
                  <p className="font-semibold text-[#26343A]">{b.blockCode}</p>
                  <Badge tone={b.pumpState === 'RUNNING' ? 'green' : 'neutral'} dot>
                    {b.pumpState}
                  </Badge>
                </div>
                <div className="grid grid-cols-3 gap-2 rounded bg-[#FAFBF9] px-2.5 py-2 font-mono text-[11px]">
                  <div>
                    <span className="block text-[9.5px] text-[#74817B]">Voltage / Amp</span>
                    <span>
                      {b.supplyVoltageVolts}V · {b.motorCurrentAmps.toFixed(1)}A
                    </span>
                  </div>
                  <div>
                    <span className="block text-[9.5px] text-[#74817B]">Power</span>
                    <span>{b.motorPowerKw.toFixed(2)} kW</span>
                  </div>
                  <div>
                    <span className="block text-[9.5px] text-[#74817B]">Today</span>
                    <span className="font-semibold text-[#3C7B1F]">
                      {(b.energy?.dailyEnergyKwh ?? 0).toFixed(2)} kWh
                    </span>
                  </div>
                </div>
              </div>
            ))
          )}
        </div>
        <div className="hidden overflow-x-auto md:block">
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-[#E3E9E4] bg-[#FAFBF9] text-[10.5px] font-semibold uppercase tracking-wider text-[#74817B] [&_th]:whitespace-nowrap">
                <th className="px-3.5 py-2.5">Block</th>
                <th className="px-3.5 py-2.5">State</th>
                <th className="px-3.5 py-2.5">Voltage</th>
                <th className="px-3.5 py-2.5">Current</th>
                <th className="px-3.5 py-2.5">Power</th>
                <th className="px-3.5 py-2.5">Today (kWh)</th>
                <th className="px-3.5 py-2.5">Month (kWh)</th>
                <th className="px-3.5 py-2.5">Runtime</th>
                <th className="px-3.5 py-2.5 text-right">SCADA</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#EEF2EE]">
              {blocks.length === 0 ? (
                <tr>
                  <td colSpan={9} className="px-4 py-8 text-center text-xs text-[#74817B]">
                    No blocks configured yet. Add a block to track motor power and kWh.
                  </td>
                </tr>
              ) : (
                blocks.map((b) => (
                  <tr key={b.systemId} className="hover:bg-[#FAFBF9]">
                    <td className="px-4 py-3">
                      <p className="font-semibold text-[#26343A]">{b.blockCode}</p>
                      <p className="font-mono text-[10.5px] text-[#74817B]">
                        {b.sourceTank.tag} &amp; {b.destinationTank.tag}
                      </p>
                    </td>
                    <td className="px-4 py-3">
                      <Badge tone={b.pumpState === 'RUNNING' ? 'green' : 'neutral'} dot>
                        {b.pumpState}
                      </Badge>
                    </td>
                    <td className="px-4 py-3 font-mono tabular-nums text-[#26343A]">
                      {b.supplyVoltageVolts} V
                    </td>
                    <td className="px-4 py-3 font-mono tabular-nums text-[#D1602D]">
                      {b.motorCurrentAmps.toFixed(1)} A
                    </td>
                    <td className="px-4 py-3 font-mono tabular-nums text-[#26343A]">
                      {b.motorPowerKw.toFixed(2)} kW / {(b.energy?.apparentPowerKva ?? 0).toFixed(2)} kVA
                    </td>
                    <td className="px-4 py-3 font-mono font-semibold tabular-nums text-[#3C7B1F]">
                      {(b.energy?.dailyEnergyKwh ?? 0).toFixed(2)} kWh
                    </td>
                    <td className="px-4 py-3 font-mono tabular-nums text-[#26343A]">
                      {(b.energy?.monthlyEnergyKwh ?? 0).toFixed(1)} kWh
                    </td>
                    <td className="px-4 py-3 font-mono tabular-nums text-[#74817B]">
                      <span className="inline-flex items-center gap-1">
                        <Clock className="h-3 w-3" />
                        {(b.energy?.runtimeHoursToday ?? 0).toFixed(1)} h
                      </span>
                    </td>
                    <td className="px-4 py-3 text-right">
                      <Link
                        to="/operations"
                        onClick={() => setSelectedSystemId(b.systemId)}
                        className="inline-flex items-center gap-1 font-medium text-[#4E9B2A] hover:underline"
                      >
                        Open <ArrowRight className="h-3.5 w-3.5" />
                      </Link>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
};
