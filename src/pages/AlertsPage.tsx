import React, { useMemo, useState } from 'react';
import { Check, CheckCheck, Droplets, Search, ShieldAlert, X } from 'lucide-react';
import { useApp } from '../app/AppContext';
import { Badge } from '../components/ui/Badge';
import { Button } from '../components/ui/Button';
import { PageHeader } from '../components/ui/PageHeader';
import { Select } from '../components/ui/Select';
import type { AlarmCategory, AlarmStatus } from '../types/domain';

const RESOLVED_VIEW_TTL_MS = 24 * 60 * 60 * 1000;

export const AlertsPage: React.FC = () => {
  const { alarms, acknowledgeAlarm, resolveAlarm, resolveAllAlarms, dismissAlarm } = useApp();
  const [query, setQuery] = useState('');
  const [statusTab, setStatusTab] = useState<'ALL' | AlarmStatus>('ALL');
  const [categoryFilter, setCategoryFilter] = useState<'ALL' | AlarmCategory>('ALL');
  const [renderNowMs] = useState(() => Date.now());

  const visibleAlarms = useMemo(() => {
    return alarms.filter((a) => {
      if (a.dismissedFromView) return false;
      if (a.status === 'Resolved' && a.resolvedAt) {
        const resolvedMs = Date.parse(a.resolvedAt);
        if (Number.isFinite(resolvedMs) && renderNowMs - resolvedMs >= RESOLVED_VIEW_TTL_MS) {
          return false;
        }
      }
      return true;
    });
  }, [alarms, renderNowMs]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return visibleAlarms.filter((a) => {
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
  }, [visibleAlarms, categoryFilter, query, statusTab]);

  const activeCount = visibleAlarms.filter((a) => a.status === 'Active').length;
  const ackCount = visibleAlarms.filter((a) => a.status === 'Acknowledged').length;

  return (
    <div className="flex flex-1 flex-col space-y-2.5 sm:space-y-3">
      <PageHeader
        eyebrow="Monitoring"
        title="Alerts & Warnings"
        subtitle="Event-driven water burst & Admin override alerts."
        infoTitle="When Alerts Trigger"
        infoText="Alerts appear automatically for real events: high/low voltage or current faults, dry-run trips, excess house water bursts, offline controllers, or unauthorized setting changes."
        right={
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <Badge tone={activeCount > 0 ? 'orange' : 'green'} dot>
              {activeCount} Active
            </Badge>
            <Badge tone="neutral">{ackCount} Acknowledged</Badge>
            {activeCount + ackCount > 0 && (
              <Button size="sm" variant="secondary" onClick={resolveAllAlarms}>
                <CheckCheck className="h-3.5 w-3.5 text-[#4E9B2A]" />
                Resolve All
              </Button>
            )}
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
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#74817B]" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search house, block, or rule…"
              className="h-8 w-56 rounded-md border border-[#DCE3DD] bg-[#FAFBF9] pl-8 pr-3 text-xs text-[#26343A] placeholder:text-[#74817B] focus:border-[#4E9B2A] focus:outline-none"
            />
          </div>

          <Select
            aria-label="Filter by alert rule"
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value as 'ALL' | AlarmCategory)}
          >
            <option value="ALL">All Rule Categories</option>
            <option value="EXCESS_WATER_USAGE">Excess Short-Period Water Usage</option>
            <option value="HARDWARE_PROTECTION_TRIP">Hardware Protection Trip</option>
            <option value="ADMIN_SETTING_OVERRIDE">Normal User Changed Admin Setting</option>
          </Select>
        </div>
      </div>

      {/* Alerts Card Setup */}
      <section className="flex flex-1 flex-col overflow-hidden rounded-lg border border-[#D4E2CF] bg-white shadow-[0_1px_4px_rgba(38,52,58,0.04)]">
        <div className="gsv-section-head flex items-center justify-between px-4 py-2.5">
          <h2 className="gsv-heading">Alerts &amp; Rule Events ({filtered.length})</h2>
        </div>

        <div className="flex flex-1 flex-col p-3 sm:p-3.5">
          {filtered.length === 0 ? (
            <div className="flex flex-1 items-center justify-center rounded-md border border-dashed border-[#C8DFBD] bg-[#FAFBF9] px-3 py-6 text-center text-xs text-[#74817B]">
              No active violations. Alerts only appear when a house exceeds short-period water
              usage or when a Normal User modifies an Admin setting.
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-3.5 md:grid-cols-2">
              {filtered.map((alarm) => (
                <div
                  key={alarm.id}
                  className={`flex flex-col justify-between rounded-lg border border-t-[3px] p-4 ${
                    alarm.severity === 'Critical'
                      ? 'border-[#F3C4C1] border-t-[#C82820] bg-[#FDECEA]/35'
                      : 'border-[#F0CFC0] border-t-[#D1602D] bg-[#FCEFE8]/35'
                  }`}
                >
                  <div>
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="inline-flex items-center gap-1 font-mono text-[10.5px] font-semibold text-[#55625C]">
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
                      <div className="flex items-center gap-1.5">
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
                        <button
                          type="button"
                          onClick={() => dismissAlarm(alarm.id)}
                          aria-label={`Remove alert ${alarm.id}`}
                          title="Remove from alerts view (saved in database for 6 months)"
                          className="rounded p-1 text-[#74817B] transition-colors hover:bg-white/80 hover:text-[#26343A]"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>

                    <p className="mt-2 font-mono text-xs font-bold text-[#26343A]">
                      {alarm.equipmentId} · {alarm.equipmentName}
                    </p>
                    <p className="mt-1 text-xs text-[#26343A]">{alarm.description}</p>
                  </div>

                  <div className="mt-3 flex items-center justify-between gap-2 border-t border-[#E6ECE5] pt-2.5">
                    <span className="font-mono text-[10.5px] text-[#74817B]">
                      {alarm.timestamp}
                      {alarm.acknowledgedBy ? ` · Ack by ${alarm.acknowledgedBy}` : ''}
                    </span>
                    <div className="flex items-center gap-1.5">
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
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </section>
    </div>
  );
};
