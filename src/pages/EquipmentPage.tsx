import React, { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowRight, Cpu, Search } from 'lucide-react';
import { useApp } from '../app/AppContext';
import { Badge } from '../components/ui/Badge';
import { Button } from '../components/ui/Button';
import { PageHeader } from '../components/ui/PageHeader';
import { Select } from '../components/ui/Select';
import { EspPairingModal } from '../components/workspace/EspPairingModal';
import { HomeExtensionNav } from '../components/workspace/HomeExtensionNav';
import type { EquipmentStatus, EquipmentType } from '../types/domain';

export const EquipmentPage: React.FC = () => {
  const navigate = useNavigate();
  const { equipment } = useApp();

  const [query, setQuery] = useState('');
  const [typeFilter, setTypeFilter] = useState<'ALL' | EquipmentType>('ALL');
  const [statusFilter, setStatusFilter] = useState<'ALL' | EquipmentStatus>('ALL');
  const [espPairOpen, setEspPairOpen] = useState(false);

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
          <div className="flex items-center gap-2">
            <Button size="sm" variant="secondary" onClick={() => setEspPairOpen(true)}>
              <Cpu className="h-3.5 w-3.5 text-[#4E9B2A]" />
              Pair ESP
            </Button>
            <span className="font-mono text-xs font-medium text-white/90">
              {filtered.length} / {equipment.length} assets
            </span>
          </div>
        }
      />

      {/* Filters */}
      <div className="flex flex-wrap items-center gap-3 rounded-lg border border-[#E3E9E4] bg-white p-3">
        <div className="relative min-w-[220px] flex-1">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#74817B]" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search by device name, ID, or location…"
            className="h-8 w-full rounded-md border border-[#DCE3DD] bg-[#FAFBF9] pl-8 pr-3 text-xs text-[#26343A] placeholder:text-[#74817B] focus:border-[#4E9B2A] focus:outline-none"
          />
        </div>

        <Select
          aria-label="Filter by equipment type"
          value={typeFilter}
          onChange={(e) => setTypeFilter(e.target.value as 'ALL' | EquipmentType)}
        >
          <option value="ALL">All Types</option>
          <option value="Tank System">Tank System</option>
          <option value="Motor">Motor</option>
          <option value="Pump">Pump</option>
          <option value="Controller">Controller</option>
        </Select>

        <Select
          aria-label="Filter by status"
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value as 'ALL' | EquipmentStatus)}
        >
          <option value="ALL">All Statuses</option>
          <option value="Operational">Operational</option>
          <option value="Standby">Standby</option>
          <option value="Warning">Warning</option>
          <option value="Offline">Offline</option>
        </Select>
      </div>

      {/* Registered Equipment Card Setup */}
      <section className="overflow-hidden rounded-lg border border-[#D4E2CF] bg-white shadow-[0_1px_4px_rgba(38,52,58,0.04)]">
        <div className="gsv-section-head flex items-center justify-between px-4 py-3">
          <h2 className="gsv-heading">Equipment &amp; Nodes ({filtered.length})</h2>
        </div>

        <div className="p-3.5 sm:p-4">
          {filtered.length === 0 ? (
            <div className="rounded-md border border-dashed border-[#C8DFBD] bg-[#FAFBF9] px-4 py-8 text-center text-xs text-[#74817B]">
              No equipment matches your filter criteria or no blocks have been added yet.
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-3">
              {filtered.map((item) => (
                <div
                  key={item.id}
                  onClick={() => navigate(`/equipment/${item.id}`)}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      navigate(`/equipment/${item.id}`);
                    }
                  }}
                  className="flex cursor-pointer flex-col justify-between rounded-lg border border-[#DCE5DA] border-t-[3px] border-t-[#4E9B2A] bg-[#FAFBF9] p-3.5 transition-all hover:border-[#4E9B2A] hover:bg-white hover:shadow-sm"
                >
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="rounded border border-[#DCE3DD] bg-white px-2 py-0.5 font-mono text-[11px] font-semibold text-[#26343A]">
                        {item.id}
                      </span>
                      <Badge tone={statusTone(item.status)} dot>
                        {item.status}
                      </Badge>
                    </div>
                    <p className="mt-2.5 text-sm font-bold text-[#1E2B30]">{item.name}</p>
                    <p className="mt-0.5 text-xs text-[#55625C]">
                      {item.type} · {item.location}
                    </p>
                  </div>

                  <div className="mt-3 flex items-center justify-between border-t border-[#E6ECE5] pt-2.5 text-[11px]">
                    <span className="font-mono text-[#74817B]">{item.lastCommunication}</span>
                    <span className="inline-flex items-center gap-1 font-semibold text-[#2D6E15]">
                      Inspect <ArrowRight className="h-3.5 w-3.5" />
                    </span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </section>
      <EspPairingModal open={espPairOpen} onClose={() => setEspPairOpen(false)} />
    </div>
  );
};
