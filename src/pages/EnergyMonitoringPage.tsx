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
import { formatCurrentMa } from '../utils/waterMetrics';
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
    <div className="space-y-3 sm:space-y-3.5">
      <PageHeader
        eyebrow="Power & Billing"
        title="Energy Monitoring"
        subtitle={`Real-time load & kWh across ${blocks.length} ${blocks.length === 1 ? 'block' : 'blocks'} (${blocks.length * 2} tanks).`}
        infoTitle="How Power & Cost Are Estimated"
        infoText="Tracks live pump wattage and daily/monthly electricity usage in kWh from your controllers, estimating billing cost at ₹8.50 per unit (kWh)."
        right={
          <Badge tone="green" dot>
            {blocks.filter((b) => b.pumpState === 'RUNNING').length} / {blocks.length} Motors Running
          </Badge>
        }
      />

      {/* Complex-wide Energy KPIs */}
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 sm:gap-3">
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

      {/* Per-Block Detailed Electrical & Energy Cards */}
      <section className="overflow-hidden rounded-lg border border-[#D4E2CF] bg-white">
        <div className="gsv-section-head flex items-center justify-between gap-2 px-4 py-3">
          <h2 className="gsv-heading">
            Block-by-Block Electrical &amp; Energy Breakdown
          </h2>
          <span className="font-mono text-[11px] font-semibold text-[#55625C]">
            {blocks.length} {blocks.length === 1 ? 'block' : 'blocks'}
          </span>
        </div>
        <div className="bg-[#FAFBF9]/50 p-3.5 sm:p-4">
          {blocks.length === 0 ? (
            <div className="rounded-lg border border-dashed border-[#D4E2CF] bg-white px-4 py-8 text-center text-xs text-[#74817B]">
              No blocks configured yet. Add a block to track motor power and kWh.
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-3">
              {blocks.map((b) => (
                <article
                  key={b.systemId}
                  className="flex flex-col justify-between gap-3 rounded-lg border border-[#D4E2CF] bg-white p-3.5 shadow-xs transition hover:border-[#4E9B2A]"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-semibold text-[#26343A]">{b.blockCode}</p>
                      <p className="truncate font-mono text-[11px] text-[#74817B]">
                        {b.sourceTank.tag} &amp; {b.destinationTank.tag}
                      </p>
                    </div>
                    <Badge tone={b.pumpState === 'RUNNING' ? 'green' : 'neutral'} dot>
                      {b.pumpState}
                    </Badge>
                  </div>

                  <div className="grid grid-cols-3 gap-2 rounded-md border border-[#E7EFE4] bg-[#FAFBF9] p-2.5 font-mono text-[11px]">
                    <div>
                      <span className="block text-[9.5px] uppercase tracking-wider text-[#74817B]">
                        Voltage
                      </span>
                      <span className="font-semibold tabular-nums text-[#26343A]">
                        {b.supplyVoltageVolts} V
                      </span>
                    </div>
                    <div>
                      <span className="block text-[9.5px] uppercase tracking-wider text-[#74817B]">
                        Current
                      </span>
                      <span className="font-semibold tabular-nums text-[#D1602D]">
                        {formatCurrentMa(b.motorCurrentAmps)}
                      </span>
                    </div>
                    <div>
                      <span className="block text-[9.5px] uppercase tracking-wider text-[#74817B]">
                        Power
                      </span>
                      <span className="font-semibold tabular-nums text-[#26343A]">
                        {b.motorPowerKw.toFixed(2)} kW
                      </span>
                      <span className="block text-[10px] tabular-nums text-[#74817B]">
                        {(b.energy?.apparentPowerKva ?? 0).toFixed(2)} kVA
                      </span>
                    </div>
                  </div>

                  <div className="grid grid-cols-3 gap-2 border-t border-[#EEF2EE] pt-2.5 text-xs">
                    <div>
                      <span className="block text-[10px] text-[#74817B]">Today</span>
                      <span className="font-mono font-semibold tabular-nums text-[#3C7B1F]">
                        {(b.energy?.dailyEnergyKwh ?? 0).toFixed(2)} kWh
                      </span>
                    </div>
                    <div>
                      <span className="block text-[10px] text-[#74817B]">Month</span>
                      <span className="font-mono font-semibold tabular-nums text-[#26343A]">
                        {(b.energy?.monthlyEnergyKwh ?? 0).toFixed(1)} kWh
                      </span>
                    </div>
                    <div>
                      <span className="block text-[10px] text-[#74817B]">Runtime</span>
                      <span className="inline-flex items-center gap-1 font-mono font-medium tabular-nums text-[#55625C]">
                        <Clock className="h-3 w-3" />
                        {(b.energy?.runtimeHoursToday ?? 0).toFixed(1)} h
                      </span>
                    </div>
                  </div>

                  <div className="flex justify-end border-t border-[#EEF2EE] pt-2.5">
                    <Link
                      to="/operations"
                      onClick={() => setSelectedSystemId(b.systemId)}
                      className="inline-flex items-center gap-1 rounded border border-[#D4E2CF] bg-[#FAFBF9] px-2.5 py-1 text-xs font-medium text-[#3C7B1F] transition hover:border-[#4E9B2A] hover:bg-[#F3FAF0]"
                    >
                      Open SCADA <ArrowRight className="h-3.5 w-3.5" />
                    </Link>
                  </div>
                </article>
              ))}
            </div>
          )}
        </div>
      </section>
    </div>
  );
};
