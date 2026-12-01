import React, { useMemo, useState } from 'react';
import { LayoutGrid, List, Plus, Search } from 'lucide-react';
import { useApp } from '../app/AppContext';
import { Badge } from '../components/ui/Badge';
import { Button } from '../components/ui/Button';
import { DemoModeBanner } from '../components/ui/DemoModeBanner';
import { Modal } from '../components/ui/Modal';
import { HomeExtensionNav } from '../components/workspace/HomeExtensionNav';
import type { ProjectStatus } from '../types/domain';

export const ProjectsPage: React.FC = () => {
  const { projects, createProject, equipment } = useApp();
  const [query, setQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'ALL' | ProjectStatus>('ALL');
  const [viewMode, setViewMode] = useState<'grid' | 'list'>('grid');
  const [modalOpen, setModalOpen] = useState(false);

  const [name, setName] = useState('');
  const [location, setLocation] = useState('Plant A · Bay 01');
  const [owner, setOwner] = useState('Controls Team');
  const [status, setStatus] = useState<ProjectStatus>('Planning');
  const [summary, setSummary] = useState('');
  const [selectedEq, setSelectedEq] = useState<string[]>(['SYS-WT-01']);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return projects.filter((p) => {
      const matchesQ =
        !q ||
        p.name.toLowerCase().includes(q) ||
        p.location.toLowerCase().includes(q) ||
        p.owner.toLowerCase().includes(q);
      const matchesS = statusFilter === 'ALL' || p.status === statusFilter;
      return matchesQ && matchesS;
    });
  }, [projects, query, statusFilter]);

  const handleCreate = (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    createProject({
      name: name.trim(),
      location,
      status,
      owner,
      associatedEquipment: selectedEq,
      summary: summary.trim() || 'Prototype engineering project entry.',
    });
    setName('');
    setSummary('');
    setModalOpen(false);
  };

  const statusTone = (s: ProjectStatus) =>
    s === 'Active' ? 'green' : s === 'Commissioning' ? 'orange' : 'neutral';

  return (
    <div className="space-y-5">
      <DemoModeBanner />
      <HomeExtensionNav />

      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-[#26343A]">Projects</h1>
          <p className="mt-1 text-xs text-[#74817B]">
            Home workspace extension · Commissioning, panel upgrades, and telemetry integration initiatives.
          </p>
        </div>
        <Button variant="primary" onClick={() => setModalOpen(true)}>
          <Plus className="h-4 w-4" />
          New Project
        </Button>
      </div>

      {/* Controls */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[#E3E9E4] bg-white p-3">
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-[#74817B]" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search projects…"
              className="h-8 w-56 rounded-md border border-[#DCE3DD] bg-[#FAFBF9] pl-8 pr-3 text-xs text-[#26343A] focus:border-[#4E9B2A] focus:outline-none"
            />
          </div>
          <select
            aria-label="Filter projects by status"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as 'ALL' | ProjectStatus)}
            className="h-8 rounded-md border border-[#DCE3DD] bg-white px-2.5 text-xs text-[#26343A] focus:border-[#4E9B2A] focus:outline-none"
          >
            <option value="ALL">All Statuses</option>
            <option value="Active">Active</option>
            <option value="Commissioning">Commissioning</option>
            <option value="Planning">Planning</option>
            <option value="Completed">Completed</option>
          </select>
        </div>

        <div className="inline-flex rounded-md border border-[#E3E9E4] bg-[#F6F8F6] p-0.5">
          <button
            type="button"
            onClick={() => setViewMode('grid')}
            aria-label="Grid view"
            className={`rounded p-1.5 ${
              viewMode === 'grid' ? 'bg-white text-[#26343A] shadow-xs' : 'text-[#74817B]'
            }`}
          >
            <LayoutGrid className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setViewMode('list')}
            aria-label="List view"
            className={`rounded p-1.5 ${
              viewMode === 'list' ? 'bg-white text-[#26343A] shadow-xs' : 'text-[#74817B]'
            }`}
          >
            <List className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {viewMode === 'grid' ? (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
          {filtered.map((p) => (
            <div key={p.id} className="flex flex-col justify-between rounded-lg border border-[#E3E9E4] bg-white p-4">
              <div>
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-[11px] font-semibold text-[#74817B]">{p.id}</span>
                  <Badge tone={statusTone(p.status)} dot>
                    {p.status}
                  </Badge>
                </div>
                <h2 className="mt-2 text-sm font-semibold text-[#26343A]">{p.name}</h2>
                <p className="mt-1 text-xs text-[#74817B]">{p.summary}</p>
              </div>
              <div className="mt-4 border-t border-[#EEF2EE] pt-3 text-[11px] text-[#74817B] space-y-1">
                <p>
                  Location: <span className="font-medium text-[#26343A]">{p.location}</span>
                </p>
                <p>
                  Equipment:{' '}
                  <span className="font-mono text-[#26343A]">
                    {p.associatedEquipment.join(', ')}
                  </span>
                </p>
                <div className="flex justify-between pt-1">
                  <span>Owner: {p.owner}</span>
                  <span>{p.lastUpdated}</span>
                </div>
              </div>
            </div>
          ))}
        </div>
      ) : (
        <div className="overflow-hidden rounded-lg border border-[#E3E9E4] bg-white">
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-[#E3E9E4] bg-[#FAFBF9] text-[11px] font-semibold uppercase tracking-wider text-[#74817B]">
                <th className="px-4 py-2.5">Project</th>
                <th className="px-4 py-2.5">Location</th>
                <th className="px-4 py-2.5">Status</th>
                <th className="px-4 py-2.5">Equipment</th>
                <th className="px-4 py-2.5">Owner</th>
                <th className="px-4 py-2.5">Updated</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#EEF2EE]">
              {filtered.map((p) => (
                <tr key={p.id} className="hover:bg-[#FAFBF9]">
                  <td className="px-4 py-3 font-medium text-[#26343A]">{p.name}</td>
                  <td className="px-4 py-3 text-[#74817B]">{p.location}</td>
                  <td className="px-4 py-3">
                    <Badge tone={statusTone(p.status)} dot>
                      {p.status}
                    </Badge>
                  </td>
                  <td className="px-4 py-3 font-mono text-[11px] text-[#26343A]">
                    {p.associatedEquipment.join(', ')}
                  </td>
                  <td className="px-4 py-3 text-[#55625C]">{p.owner}</td>
                  <td className="px-4 py-3 text-[#74817B]">{p.lastUpdated}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Create Project Modal */}
      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title="Create Project (Demo)"
        subtitle="Creates a local workspace project entry for Phase 1 demonstration."
        footer={
          <>
            <Button variant="secondary" size="sm" onClick={() => setModalOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" form="create-project-form" variant="primary" size="sm">
              Create Project
            </Button>
          </>
        }
      >
        <form id="create-project-form" onSubmit={handleCreate} className="space-y-3">
          <div>
            <label className="block text-xs font-medium text-[#26343A]">Project Name</label>
            <input
              required
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g., Bay 02 Ultrasonic Calibration"
              className="mt-1 h-8 w-full rounded-md border border-[#DCE3DD] bg-[#FAFBF9] px-2.5 text-xs focus:border-[#4E9B2A] focus:outline-none"
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-[#26343A]">Location</label>
              <input
                type="text"
                value={location}
                onChange={(e) => setLocation(e.target.value)}
                className="mt-1 h-8 w-full rounded-md border border-[#DCE3DD] bg-[#FAFBF9] px-2.5 text-xs focus:border-[#4E9B2A] focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#26343A]">Status</label>
              <select
                value={status}
                onChange={(e) => setStatus(e.target.value as ProjectStatus)}
                className="mt-1 h-8 w-full rounded-md border border-[#DCE3DD] bg-white px-2.5 text-xs focus:border-[#4E9B2A] focus:outline-none"
              >
                <option value="Planning">Planning</option>
                <option value="Commissioning">Commissioning</option>
                <option value="Active">Active</option>
                <option value="Completed">Completed</option>
              </select>
            </div>
          </div>
          <div>
            <label className="block text-xs font-medium text-[#26343A]">Owner</label>
            <input
              type="text"
              value={owner}
              onChange={(e) => setOwner(e.target.value)}
              className="mt-1 h-8 w-full rounded-md border border-[#DCE3DD] bg-[#FAFBF9] px-2.5 text-xs focus:border-[#4E9B2A] focus:outline-none"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-[#26343A]">
              Primary Equipment Tag
            </label>
            <select
              value={selectedEq[0]}
              onChange={(e) => setSelectedEq([e.target.value])}
              className="mt-1 h-8 w-full rounded-md border border-[#DCE3DD] bg-white px-2.5 text-xs focus:border-[#4E9B2A] focus:outline-none"
            >
              {equipment.map((eq) => (
                <option key={eq.id} value={eq.id}>
                  {eq.id} — {eq.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-[#26343A]">Summary</label>
            <textarea
              rows={2}
              value={summary}
              onChange={(e) => setSummary(e.target.value)}
              placeholder="Scope and commissioning notes…"
              className="mt-1 w-full rounded-md border border-[#DCE3DD] bg-[#FAFBF9] p-2.5 text-xs focus:border-[#4E9B2A] focus:outline-none"
            />
          </div>
        </form>
      </Modal>
    </div>
  );
};
