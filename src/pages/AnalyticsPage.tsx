import React, { useMemo, useState } from 'react';
import { Activity, Droplets, Gauge, Zap } from 'lucide-react';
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
import { TelemetryChart } from '../components/charts/TelemetryChart';
import { Badge } from '../components/ui/Badge';
import { InfoTip } from '../components/ui/InfoTip';
import { PageHeader } from '../components/ui/PageHeader';

type MetricChoice = 'levels' | 'electrical' | 'flow';

export const AnalyticsPage: React.FC = () => {
  const { scadaSystems, blockTrends, selectedSystemId } = useApp();
  const blocks = Object.values(scadaSystems);
  const [blockId, setBlockId] = useState<string>(selectedSystemId || 'BLK-CENTRAL');
  const [metric, setMetric] = useState<MetricChoice>('levels');

  const activeBlock = scadaSystems[blockId] ?? blocks[0];
  const seriesPoints = activeBlock ? (blockTrends[activeBlock.systemId] ?? []) : [];

  // Derived deterministic calculations from actual measured / tracked values
  const totals = useMemo(() => {
    let totalConsumedL = 0;
    let totalRoofStoredL = 0;
    let totalRoofCapacityL = 0;
    let totalDailyKwh = 0;
    let totalFlowLpm = 0;
    let activeHouses = 0;
    let totalHouses = 0;
    let cutoffHouses = 0;

    for (const blk of blocks) {
      totalDailyKwh += blk.energy?.dailyEnergyKwh ?? 0;
      totalRoofCapacityL += blk.destinationTank.capacityLiters;
      totalRoofStoredL +=
        (blk.destinationTank.levelPercent / 100) * blk.destinationTank.capacityLiters;
      for (const h of blk.destinationTank.floorUsers) {
        totalHouses += 1;
        totalConsumedL += h.dailyLiters;
        if (h.cutoffActive) {
          cutoffHouses += 1;
        } else if (blk.outletValveState === 'OPEN' && h.drawingWater) {
          totalFlowLpm += h.flowRateLpm;
          activeHouses += 1;
        }
      }
    }

    const specificEnergyPer1000L =
      totalConsumedL > 0 ? (totalDailyKwh / (totalConsumedL / 1000)) : 0;

    return {
      totalConsumedL,
      totalRoofStoredL,
      totalRoofCapacityL,
      totalDailyKwh,
      totalFlowLpm,
      activeHouses,
      totalHouses,
      cutoffHouses,
      specificEnergyPer1000L,
    };
  }, [blocks]);

  const blockComparisonData = useMemo(
    () =>
      blocks.map((blk) => {
        const consumedL = blk.destinationTank.floorUsers.reduce(
          (sum, h) => sum + h.dailyLiters,
          0
        );
        return {
          block: `${blk.blockCode}`,
          consumedL: Math.round(consumedL),
          energyKwh: Number((blk.energy?.dailyEnergyKwh ?? 0).toFixed(2)),
          roofPct: Number(blk.destinationTank.levelPercent.toFixed(1)),
        };
      }),
    [blocks]
  );

  if (!activeBlock) {
    return (
      <div className="space-y-5">
        <PageHeader
          eyebrow="Telemetry"
          title="Water & Energy Analytics"
          subtitle="Measured block usage, storage reserves, and pumping efficiency."
        />
        <div className="rounded-lg border border-dashed border-[#C8DFBD] bg-white px-6 py-10 text-center text-xs text-[#74817B]">
          No blocks configured yet. Add a block and stream telemetry to view charts and analytics.
        </div>
      </div>
    );
  }

  const chartSeries =
    metric === 'levels'
      ? [
          {
            key: 'sourceLevel',
            label: `${activeBlock.sourceTank.tag} (Ground Tank)`,
            color: '#26343A',
            unit: '%',
          },
          {
            key: 'destinationLevel',
            label: `${activeBlock.destinationTank.tag} (Roof Tank)`,
            color: '#4E9B2A',
            unit: '%',
          },
        ]
      : metric === 'electrical'
        ? [
            { key: 'motorCurrent', label: 'Motor Current', color: '#4E9B2A', unit: 'A' },
            { key: 'motorPowerKw', label: 'Active Power', color: '#D1602D', unit: 'kW' },
            { key: 'supplyVoltageVolts', label: 'Line Voltage', color: '#26343A', unit: 'V' },
          ]
        : [
            { key: 'flowRateLpm', label: 'Pump Inflow Rate', color: '#4E9B2A', unit: 'L/min' },
            { key: 'consumptionLpm', label: 'Houses Draw Rate', color: '#D1602D', unit: 'L/min' },
          ];

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow="Telemetry"
        title="Water & Energy Analytics"
        subtitle="Measured block usage, storage reserves, and pumping efficiency."
        infoTitle="How Analytics Are Computed"
        infoText="Every chart and metric derives deterministically from tank volumes, motor electrical load (√3·V·I·PF), specific energy (kWh per 1,000 L), and active house meters."
        right={
          <Badge
            tone={activeBlock.dataSource === 'LIVE_HARDWARE' ? 'green' : 'neutral'}
            dot
          >
            {activeBlock.dataSource === 'LIVE_HARDWARE' ? 'LIVE HARDWARE' : 'MEASURED STREAM'}
          </Badge>
        }
      />

      {/* Calculated Complex KPIs */}
      <div className="grid grid-cols-2 gap-2.5 sm:gap-4 lg:grid-cols-4">
        <div className="rounded-lg border border-[#E3E9E4] border-t-2 border-t-[#4E9B2A] bg-white p-3 sm:p-4">
          <div className="flex items-center justify-between gap-1 text-[11px] sm:text-xs text-[#5E6D66]">
            <span className="flex items-center gap-1 font-medium">
              Water Consumed
              <InfoTip
                title="Total Water Consumed"
                content={`Live outflow ${totals.totalFlowLpm.toFixed(1)} L/min · ${totals.activeHouses} drawing.`}
              />
            </span>
            <Droplets className="h-4 w-4 shrink-0 text-[#4E9B2A]" />
          </div>
          <p className="mt-1.5 font-mono text-xl sm:text-2xl font-semibold tabular-nums text-[#26343A]">
            {Math.round(totals.totalConsumedL).toLocaleString()}{' '}
            <span className="text-xs sm:text-sm font-normal text-[#74817B]">L</span>
          </p>
        </div>

        <div className="rounded-lg border border-[#E3E9E4] border-t-2 border-t-[#4E9B2A] bg-white p-3 sm:p-4">
          <div className="flex items-center justify-between gap-1 text-[11px] sm:text-xs text-[#5E6D66]">
            <span className="flex items-center gap-1 font-medium">
              Roof Reserve
              <InfoTip
                title="Overhead Storage Reserve"
                content={`Of ${Math.round(totals.totalRoofCapacityL).toLocaleString()} L roof capacity across ${blocks.length} ${blocks.length === 1 ? 'block' : 'blocks'}.`}
              />
            </span>
            <Gauge className="h-4 w-4 shrink-0 text-[#4E9B2A]" />
          </div>
          <p className="mt-1.5 font-mono text-xl sm:text-2xl font-semibold tabular-nums text-[#26343A]">
            {Math.round(totals.totalRoofStoredL).toLocaleString()}{' '}
            <span className="text-xs sm:text-sm font-normal text-[#74817B]">L</span>
          </p>
        </div>

        <div className="rounded-lg border border-[#E3E9E4] border-t-2 border-t-[#D1602D] bg-white p-3 sm:p-4">
          <div className="flex items-center justify-between gap-1 text-[11px] sm:text-xs text-[#5E6D66]">
            <span className="flex items-center gap-1 font-medium">
              Energy / kL
              <InfoTip
                title="Specific Pumping Energy"
                content={`Computed from ${totals.totalDailyKwh.toFixed(1)} kWh / ${(totals.totalConsumedL / 1000).toFixed(2)} kL.`}
              />
            </span>
            <Zap className="h-4 w-4 shrink-0 text-[#D1602D]" />
          </div>
          <p className="mt-1.5 font-mono text-xl sm:text-2xl font-semibold tabular-nums text-[#26343A]">
            {totals.specificEnergyPer1000L.toFixed(2)}{' '}
            <span className="text-xs sm:text-sm font-normal text-[#74817B]">kWh/kL</span>
          </p>
        </div>

        <div className="rounded-lg border border-[#E3E9E4] border-t-2 border-t-[#C82820] bg-white p-3 sm:p-4">
          <div className="flex items-center justify-between gap-1 text-[11px] sm:text-xs text-[#5E6D66]">
            <span className="flex items-center gap-1 font-medium">
              Cutoffs
              <InfoTip
                title="Quota Cutoffs Triggered"
                content="Houses locked at 0 L/min after exceeding assigned cap."
              />
            </span>
            <Activity className="h-4 w-4 shrink-0 text-[#C82820]" />
          </div>
          <p className="mt-1.5 font-mono text-xl sm:text-2xl font-semibold tabular-nums text-[#26343A]">
            {totals.cutoffHouses}{' '}
            <span className="text-xs sm:text-sm font-normal text-[#74817B]">/ {totals.totalHouses}</span>
          </p>
        </div>
      </div>

      {/* Selector Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[#E3E9E4] bg-white p-3">
        <div className="flex flex-wrap items-center gap-2.5">
          <select
            aria-label="Select apartment block"
            value={activeBlock.systemId}
            onChange={(e) => setBlockId(e.target.value)}
            className="h-8 rounded-md border border-[#DCE3DD] bg-white px-2.5 text-xs font-medium text-[#26343A] focus:border-[#4E9B2A] focus:outline-none"
          >
            {blocks.map((blk) => (
              <option key={blk.systemId} value={blk.systemId}>
                {blk.blockCode} Block ({blk.sourceTank.tag} / {blk.destinationTank.tag})
              </option>
            ))}
          </select>

          <select
            aria-label="Select metric"
            value={metric}
            onChange={(e) => setMetric(e.target.value as MetricChoice)}
            className="h-8 rounded-md border border-[#DCE3DD] bg-white px-2.5 text-xs text-[#26343A] focus:border-[#4E9B2A] focus:outline-none"
          >
            <option value="levels">Tank Levels (%)</option>
            <option value="electrical">Motor Voltage, Current &amp; Power (V / A / kW)</option>
            <option value="flow">Pump Inflow vs House Draw (L/min)</option>
          </select>
        </div>

        <span className="font-mono text-[11px] text-[#74817B]">
          {seriesPoints.length} live samples recorded for {activeBlock.blockCode} Block
        </span>
      </div>

      {/* Live Measured Time-Series Chart */}
      <section className="rounded-lg border border-[#D4E2CF] bg-white p-5">
        <div className="gsv-section-head -mx-5 -mt-5 mb-4 flex flex-wrap items-center justify-between gap-2 rounded-t-[7px] px-5 py-3.5">
          <div>
            <h2 className="gsv-heading">
              {activeBlock.blockCode} Block — Live Measured Trend
            </h2>
            <p className="text-[11px] text-[#5E6D66]">
              Appended directly from actual tick / ESP32 hardware telemetry packets (zero random noise)
            </p>
          </div>
          <span className="font-mono text-xs text-[#26343A]">
            {activeBlock.supplyVoltageVolts} V · {activeBlock.motorCurrentAmps.toFixed(1)} A ·{' '}
            {activeBlock.motorPowerKw.toFixed(2)} kW
          </span>
        </div>

        <TelemetryChart
          data={seriesPoints as unknown as Record<string, string | number>[]}
          xKey="time"
          series={chartSeries}
          height={280}
          yDomain={metric === 'levels' ? [0, 100] : ['auto', 'auto']}
        />
      </section>

      {/* Block-to-Block Water & Energy Comparison */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <section className="rounded-lg border border-[#D4E2CF] bg-white p-5 lg:col-span-6">
          <div className="gsv-section-head -mx-5 -mt-5 mb-4 rounded-t-[7px] px-5 py-3.5">
            <h2 className="gsv-heading">
              Water Consumption Across 5 Blocks (Liters)
            </h2>
            <p className="text-[11px] text-[#5E6D66]">
              Actual sum of the 5 houses inside each block
            </p>
          </div>
          <div className="h-[240px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={blockComparisonData} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#EEF2EE" />
                <XAxis dataKey="block" tick={{ fontSize: 11, fill: '#55625C' }} />
                <YAxis tick={{ fontSize: 11, fill: '#55625C' }} />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#FFFFFF',
                    border: '1px solid #DCE5DA',
                    borderRadius: 8,
                    fontSize: 12,
                  }}
                />
                <Bar dataKey="consumedL" name="Total Consumed (L)" fill="#4E9B2A" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </section>

        <section className="rounded-lg border border-[#D4E2CF] bg-white p-5 lg:col-span-6">
          <div className="gsv-section-head -mx-5 -mt-5 mb-4 rounded-t-[7px] px-5 py-3.5">
            <h2 className="gsv-heading">
              {activeBlock.blockCode} Block · House Consumption Breakdown
            </h2>
            <p className="text-[11px] text-[#5E6D66]">
              Comparing cumulative liters and short-window limit compliance per house
            </p>
          </div>
          <div className="space-y-3">
            {activeBlock.destinationTank.floorUsers.map((house) => {
              const barPct = Math.min(100, Math.round((house.dailyLiters / 1200) * 100));
              return (
                <div key={house.id} className="space-y-1">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-medium text-[#26343A]">
                      {house.userName}{' '}
                      <span className="font-mono text-[10.5px] text-[#74817B]">
                        ({house.floorLabel})
                      </span>
                    </span>
                    <span className="font-mono text-xs tabular-nums text-[#26343A]">
                      {house.dailyLiters.toFixed(1)} L{' '}
                      {house.cutoffActive ? (
                        <span className="font-semibold text-[#C82820]">· CUTOFF</span>
                      ) : house.assignedLimitLiters !== null ? (
                        <span className="text-[#D1602D]">/ {house.assignedLimitLiters} L</span>
                      ) : (
                        <span className="text-[#74817B]">· {house.flowRateLpm.toFixed(1)} L/m</span>
                      )}
                    </span>
                  </div>
                  <div className="h-2 w-full overflow-hidden rounded-full bg-[#EEF2EE]">
                    <div
                      className={`h-full rounded-full transition-all ${
                        house.cutoffActive
                          ? 'bg-[#C82820]'
                          : house.assignedLimitLiters !== null
                            ? 'bg-[#D1602D]'
                            : 'bg-[#4E9B2A]'
                      }`}
                      style={{ width: `${barPct}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      </div>
    </div>
  );
};
