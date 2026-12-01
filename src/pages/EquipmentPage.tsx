import React, { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowRight, Search } from 'lucide-react';
import { useApp } from '../app/AppContext';
import { Badge } from '../components/ui/Badge';
import { PageHeader } from '../components/ui/PageHeader';
import { HomeExtensionNav } from '../components/workspace/HomeExtensionNav';
import type { EquipmentStatus, EquipmentType } from '../types/domain';

export const EquipmentPage: React.FC = () => {
  const navigate = useNavigate();
  const { equipment, settings } = useApp();

  const [query, setQuery] = useState('');
  const [typeFilter, setTypeFilter] = useState<'ALL' | EquipmentType>('ALL');
  const [statusFilter, setStatusFilter] = useState<'ALL' | EquipmentStatus>('ALL');

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return equipment.filter((item) => {
      const matchesQuery =
        !q ||
        item.name.toLowerCase().includes(q) ||
        item.id.toLowerCase().includes(q) ||
        item.location.toLowerCase().includes(q);
      const matchesType = typeFilter === 'ALL' || item.type === typeFilter;
      const matchesStatus = statusFilter === 'ALL' || item.status === statusFilter;
      return matchesQuery && matchesType && matchesStatus;
    });
  }, [equipment, query, statusFilter, typeFilter]);

  const statusTone = (status: EquipmentStatus) => {
    if (status === 'Operational') return 'green';
    if (status === 'Warning') return 'orange';
    if (status === 'Offline') return 'red';
    return 'neutral';
  };

  return (
    <div className="space-y-5">
      <HomeExtensionNav />

      <PageHeader
        eyebrow="Home · Assets"
        title="Equipment & Nodes"
        subtitle="Controllers, pumps, motors, and block tank systems."
        infoTitle="Hardware Registry"
        infoText="Central Block holds the primary ESP32 hardware testbed (CTRL-C-01). Click Inspect on any asset for live telemetry and electrical specs."
        right={
          <span className="font-mono text-xs font-medium text-[#55625C]">
            {filtered.length} / {equipment.length} assets
          </span>
        }
      />

      {/* Filters */}
      <div className="flex flex-wrap items-center gap-3 rounded-lg border border-[#E3E9E4] bg-white p-3">
        <div className="relative min-w-[220px] flex-1">
          <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-[#74817B]" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search by device name, ID, or location…"
            className="h-8 w-full rounded-md border border-[#DCE3DD] bg-[#FAFBF9] pl-8 pr-3 text-xs text-[#26343A] placeholder:text-[#74817B] focus:border-[#4E9B2A] focus:outline-none"
          />
        </div>

        <select
          aria-label="Filter by equipment type"
          value={typeFilter}
          onChange={(e) => setTypeFilter(e.target.value as 'ALL' | EquipmentType)}
          className="h-8 rounded-md border border-[#DCE3DD] bg-white px-2.5 text-xs text-[#26343A] focus:border-[#4E9B2A] focus:outline-none"
        >
          <option value="ALL">All Types</option>
          <option value="Tank System">Tank System</option>
          <option value="Motor">Motor</option>
          <option value="Pump">Pump</option>
          <option value="Controller">Controller</option>
        </select>

        <select
          aria-label="Filter by status"
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value as 'ALL' | EquipmentStatus)}
          className="h-8 rounded-md border border-[#DCE3DD] bg-white px-2.5 text-xs text-[#26343A] focus:border-[#4E9B2A] focus:outline-none"
        >
          <option value="ALL">All Statuses</option>
          <option value="Operational">Operational</option>
          <option value="Standby">Standby</option>
          <option value="Warning">Warning</option>
          <option value="Offline">Offline</option>
        </select>
      </div>

      {/* Responsive Equipment Cards (Mobile) + Table (Desktop/Tablet) */}
      <div className="overflow-hidden rounded-lg border border-[#E3E9E4] bg-white">
        <div className="divide-y divide-[#EEF2EE] md:hidden">
          {filtered.length === 0 ? (
            <div className="px-4 py-8 text-center text-xs text-[#74817B]">
              No equipment matches your current filter criteria.
            </div>
          ) : (
            filtered.map((item) => (
              <div
                key={`m-${item.id}`}
                onClick={() => navigate(`/equipment/${item.id}`)}
                className="cursor-pointer space-y-1.5 p-3 text-xs hover:bg-[#FAFBF9]"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono font-semibold text-[#26343A]">{item.id}</span>
                  <Badge tone={statusTone(item.status)} dot>
                    {item.status}
                  </Badge>
                </div>
                <p className="font-medium text-[#26343A]">{item.name}</p>
                <p className="text-[11px] text-[#74817B]">
                  {item.type} · {item.location}
                </p>
              </div>
            ))
          )}
        </div>
        <div className="hidden overflow-x-auto md:block">
          <table className="w-full border-collapse text-left">
            <thead>
              <tr className="border-b border-[#E3E9E4] bg-[#FAFBF9] text-[10.5px] font-semibold uppercase tracking-wider text-[#74817B] [&_th]:whitespace-nowrap">
                <th className="px-3.5 py-2.5">Equipment ID</th>
                <th className="px-3.5 py-2.5">Device Name</th>
                <th className="px-3.5 py-2.5">Type</th>
                <th className="px-3.5 py-2.5">Location</th>
                <th className="px-3.5 py-2.5">Status</th>
                <th className="px-3.5 py-2.5">Last Comm.</th>
                <th className="px-3.5 py-2.5 text-right">Details</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#EEF2EE] text-xs">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-4 py-8 text-center text-[#74817B]">
                    No equipment matches your current filter criteria.
                  </td>
                </tr>
              ) : (
                filtered.map((item) => (
                  <tr
                    key={item.id}
                    onClick={() => navigate(`/equipment/${item.id}`)}
                    className="cursor-pointer transition-colors hover:bg-[#FAFBF9]"
                  >
                    <td
                      className={`px-4 font-mono font-semibold text-[#26343A] ${
                        settings.compactTables ? 'py-2' : 'py-3'
                      }`}
                    >
                      {item.id}
                    </td>
                    <td className="px-4 font-medium text-[#26343A]">{item.name}</td>
                    <td className="px-4 text-[#55625C]">{item.type}</td>
                    <td className="px-4 text-[#74817B]">{item.location}</td>
                    <td className="px-4">
                      <Badge tone={statusTone(item.status)} dot>
                        {item.status}
                      </Badge>
                    </td>
                    <td className="px-4 font-mono text-[11px] text-[#74817B]">
                      {item.lastCommunication}
                    </td>
                    <td className="px-4 text-right">
                      <span className="inline-flex items-center gap-1 font-medium text-[#4E9B2A]">
                        Inspect <ArrowRight className="h-3.5 w-3.5" />
                      </span>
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
