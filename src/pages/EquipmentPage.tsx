import React, { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowRight, Search } from 'lucide-react';
import { useApp } from '../app/AppContext';
import { Badge } from '../components/ui/Badge';
import { DemoModeBanner } from '../components/ui/DemoModeBanner';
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
      <DemoModeBanner />
      <HomeExtensionNav />

      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-[#26343A]">
            Equipment Inventory
          </h1>
          <p className="mt-1 text-xs text-[#74817B]">
            Home workspace extension · Motors, centrifugal pumps, tank systems, and ESP32 field controllers registered in this workspace.
          </p>
        </div>
        <span className="font-mono text-xs text-[#74817B]">
          {filtered.length} of {equipment.length} assets
        </span>
      </div>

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

      {/* Clean scannable table */}
      <div className="overflow-hidden rounded-lg border border-[#E3E9E4] bg-white">
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left">
            <thead>
              <tr className="border-b border-[#E3E9E4] bg-[#FAFBF9] text-[11px] font-semibold uppercase tracking-wider text-[#74817B]">
                <th className="px-4 py-2.5">Equipment ID</th>
                <th className="px-4 py-2.5">Device Name</th>
                <th className="px-4 py-2.5">Type</th>
                <th className="px-4 py-2.5">Location</th>
                <th className="px-4 py-2.5">Status</th>
                <th className="px-4 py-2.5">Last Comm.</th>
                <th className="px-4 py-2.5 text-right">Details</th>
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
