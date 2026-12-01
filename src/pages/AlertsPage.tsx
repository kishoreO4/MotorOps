import React, { useMemo, useState } from 'react';
import { Check, CheckCheck, Droplets, Search, ShieldAlert } from 'lucide-react';
import { useApp } from '../app/AppContext';
import { Badge } from '../components/ui/Badge';
import { Button } from '../components/ui/Button';
import { PageHeader } from '../components/ui/PageHeader';
import type { AlarmCategory, AlarmStatus } from '../types/domain';

export const AlertsPage: React.FC = () => {
  const { alarms, acknowledgeAlarm, resolveAlarm } = useApp();
  const [query, setQuery] = useState('');
  const [statusTab, setStatusTab] = useState<'ALL' | AlarmStatus>('ALL');
  const [categoryFilter, setCategoryFilter] = useState<'ALL' | AlarmCategory>('ALL');

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return alarms.filter((a) => {
      const matchesQ =
        !q ||
        a.id.toLowerCase().includes(q) ||
        a.equipmentId.toLowerCase().includes(q) ||
        a.equipmentName.toLowerCase().includes(q) ||
        a.description.toLowerCase().includes(q);
      const matchesStatus = statusTab === 'ALL' || a.status === statusTab;
      const matchesCategory = categoryFilter === 'ALL' || a.category === categoryFilter;
      return matchesQ && matchesStatus && matchesCategory;
    });
  }, [alarms, categoryFilter, query, statusTab]);

  const activeCount = alarms.filter((a) => a.status === 'Active').length;
  const ackCount = alarms.filter((a) => a.status === 'Acknowledged').length;

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow="Monitoring"
        title="Alerts & Warnings"
        subtitle="Event-driven water burst & Admin override alerts."
        infoTitle="Alert Generation Policy"
        infoText="MotorOps generates zero fake alerts. Alerts trigger only when: (1) a house exceeds its short-period water burst limit / reaches cutoff, or (2) a Normal User changes an Admin/Manager setting."
        right={
          <div className="flex items-center gap-2 text-xs">
            <Badge tone={activeCount > 0 ? 'orange' : 'green'} dot>
              {activeCount} Active
            </Badge>
            <Badge tone="neutral">{ackCount} Acknowledged</Badge>
          </div>
        }
      />

      {/* Filter Bar & Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[#E3E9E4] bg-white p-3">
        <div className="inline-flex rounded-md border border-[#E3E9E4] bg-[#F6F8F6] p-0.5">
          {(['ALL', 'Active', 'Acknowledged', 'Resolved'] as const).map((tab) => (
            <button
              key={tab}
              type="button"
              onClick={() => setStatusTab(tab)}
              className={`rounded px-2.5 py-1 text-xs font-medium transition-colors ${
                statusTab === tab
                  ? 'bg-white text-[#26343A] shadow-xs'
                  : 'text-[#74817B] hover:text-[#26343A]'
              }`}
            >
              {tab === 'ALL' ? 'All Alerts' : tab}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-[#74817B]" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search house, block, or rule…"
              className="h-8 w-56 rounded-md border border-[#DCE3DD] bg-[#FAFBF9] pl-8 pr-3 text-xs text-[#26343A] placeholder:text-[#74817B] focus:border-[#4E9B2A] focus:outline-none"
            />
          </div>

          <select
            aria-label="Filter by alert rule"
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value as 'ALL' | AlarmCategory)}
            className="h-8 rounded-md border border-[#DCE3DD] bg-white px-2.5 text-xs text-[#26343A] focus:border-[#4E9B2A] focus:outline-none"
          >
            <option value="ALL">All Rule Categories</option>
            <option value="EXCESS_WATER_USAGE">Excess Short-Period Water Usage</option>
            <option value="ADMIN_SETTING_OVERRIDE">Normal User Changed Admin Setting</option>
          </select>
        </div>
      </div>

      {/* Alarm Mobile Cards + Desktop Table */}
      <div className="overflow-hidden rounded-lg border border-[#E3E9E4] bg-white">
        <div className="divide-y divide-[#EEF2EE] md:hidden">
          {filtered.length === 0 ? (
            <div className="px-4 py-8 text-center text-xs text-[#74817B]">
              No active violations.
            </div>
          ) : (
            filtered.map((alarm) => (
              <div key={`m-${alarm.id}`} className="space-y-2 p-3 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    <Badge tone={alarm.severity === 'Critical' ? 'red' : 'orange'} dot>
                      {alarm.severity}
                    </Badge>
                    <span className="font-mono font-semibold text-[#26343A]">
                      {alarm.equipmentId}
                    </span>
                  </div>
                  <Badge
                    tone={
                      alarm.status === 'Active'
                        ? 'orange'
                        : alarm.status === 'Acknowledged'
                          ? 'neutral'
                          : 'green'
                    }
                  >
                    {alarm.status}
                  </Badge>
                </div>
                <p className="text-[#26343A]">{alarm.description}</p>
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-[10.5px] text-[#74817B]">{alarm.timestamp}</span>
                  <div className="flex items-center gap-1.5">
                    {alarm.status === 'Active' && (
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => acknowledgeAlarm(alarm.id)}
                      >
                        Ack
                      </Button>
                    )}
                    {alarm.status !== 'Resolved' && (
                      <Button size="sm" variant="ghost" onClick={() => resolveAlarm(alarm.id)}>
                        Resolve
                      </Button>
                    )}
                  </div>
                </div>
              </div>
            ))
          )}
        </div>
        <div className="hidden overflow-x-auto md:block">
          <table className="w-full border-collapse text-left">
            <thead>
              <tr className="border-b border-[#E3E9E4] bg-[#FAFBF9] text-[11px] font-semibold uppercase tracking-wider text-[#74817B]">
                <th className="px-3.5 py-2.5 whitespace-nowrap">Rule / Severity</th>
                <th className="px-3.5 py-2.5 whitespace-nowrap">Target House / Block</th>
                <th className="px-3.5 py-2.5">Description</th>
                <th className="px-3.5 py-2.5 whitespace-nowrap">Timestamp</th>
                <th className="px-3.5 py-2.5 whitespace-nowrap">State</th>
                <th className="px-3.5 py-2.5 text-right whitespace-nowrap">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#EEF2EE] text-xs">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-10 text-center text-[#74817B]">
                    No active violations. Alerts only appear when a house exceeds short-period water
                    usage or when a Normal User modifies an Admin/Manager setting.
                  </td>
                </tr>
              ) : (
                filtered.map((alarm) => (
                  <tr key={alarm.id} className="hover:bg-[#FAFBF9]">
                    <td className="px-3.5 py-3 whitespace-nowrap">
                      <div className="flex flex-col gap-1">
                        <Badge
                          tone={alarm.severity === 'Critical' ? 'red' : 'orange'}
                          dot
                        >
                          {alarm.severity}
                        </Badge>
                        <span className="inline-flex items-center gap-1 font-mono text-[10px] text-[#74817B]">
                          {alarm.category === 'ADMIN_SETTING_OVERRIDE' ? (
                            <>
                              <ShieldAlert className="h-3 w-3 text-[#D1602D]" />
                              Admin Override
                            </>
                          ) : (
                            <>
                              <Droplets className="h-3 w-3 text-[#C82820]" />
                              Water Excess
                            </>
                          )}
                        </span>
                      </div>
                    </td>
                    <td className="px-3.5 py-3">
                      <p className="font-mono font-semibold text-[#26343A] whitespace-nowrap">
                        {alarm.equipmentId}
                      </p>
                      <p className="text-[11px] text-[#74817B]">{alarm.equipmentName}</p>
                    </td>
                    <td className="px-3.5 py-3 text-[#26343A]">{alarm.description}</td>
                    <td className="px-3.5 py-3 font-mono text-[11px] tabular-nums text-[#74817B] whitespace-nowrap">
                      {alarm.timestamp}
                    </td>
                    <td className="px-3.5 py-3 whitespace-nowrap">
                      <Badge
                        tone={
                          alarm.status === 'Active'
                            ? 'orange'
                            : alarm.status === 'Acknowledged'
                              ? 'neutral'
                              : 'green'
                        }
                      >
                        {alarm.status}
                      </Badge>
                      {alarm.acknowledgedBy && (
                        <p className="mt-0.5 text-[10px] text-[#74817B]">
                          by {alarm.acknowledgedBy}
                        </p>
                      )}
                    </td>
                    <td className="px-3.5 py-3 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1.5">
                        {alarm.status === 'Active' && (
                          <Button
                            size="sm"
                            variant="secondary"
                            onClick={() => acknowledgeAlarm(alarm.id)}
                          >
                            <Check className="h-3.5 w-3.5 text-[#4E9B2A]" />
                            Ack
                          </Button>
                        )}
                        {alarm.status !== 'Resolved' && (
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => resolveAlarm(alarm.id)}
                          >
                            <CheckCheck className="h-3.5 w-3.5" />
                            Resolve
                          </Button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
