import React from 'react';
import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';

export interface ChartSeriesConfig {
  key: string;
  label: string;
  color: string;
  unit?: string;
}

interface TelemetryChartProps {
  data: Record<string, string | number>[];
  xKey: string;
  series: ChartSeriesConfig[];
  height?: number;
  yDomain?: [number, number] | ['auto', 'auto'];
}

export const TelemetryChart: React.FC<TelemetryChartProps> = ({
  data,
  xKey,
  series,
  height = 220,
  yDomain = ['auto', 'auto'],
}) => {
  if (!data || data.length === 0) {
    return (
      <div
        style={{ minHeight: Math.min(140, height) }}
        className="flex flex-col items-center justify-center rounded-md border border-dashed border-[#D4E2CF] bg-[#FAFBF9] px-4 py-6 text-center"
      >
        <p className="text-xs font-semibold text-[#26343A]">No Live Samples Recorded Yet</p>
        <p className="mt-1 text-[11px] text-[#74817B]">
          Trend curves will appear automatically as live hardware telemetry arrives.
        </p>
      </div>
    );
  }

  return (
    <div style={{ width: '100%', height }}>
      <ResponsiveContainer>
        <LineChart data={data} margin={{ top: 8, right: 12, left: -16, bottom: 0 }}>
          <CartesianGrid stroke="#EEF2EE" vertical={false} />
          <XAxis
            dataKey={xKey}
            tick={{ fontSize: 11, fill: '#74817B' }}
            axisLine={{ stroke: '#E3E9E4' }}
            tickLine={false}
          />
          <YAxis
            domain={yDomain}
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
              color: '#26343A',
              boxShadow: '0 4px 12px rgba(38, 52, 58, 0.06)',
            }}
          />
          {series.map((s) => (
            <Line
              key={s.key}
              type="monotone"
              dataKey={s.key}
              name={s.unit ? `${s.label} (${s.unit})` : s.label}
              stroke={s.color}
              strokeWidth={2}
              dot={false}
              activeDot={{ r: 4, strokeWidth: 0 }}
              isAnimationActive={false}
            />
          ))}
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
};
