import React, { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { AnimatePresence, motion } from 'framer-motion';
import { ArrowRight, Cpu, FolderKanban, LayoutGrid, Search, Activity } from 'lucide-react';
import { useApp } from '../../app/AppContext';
import type { AppSectionKey } from '../../types/domain';

const PAGE_ENTRIES: Array<{ label: string; to: string; sectionKey?: AppSectionKey; adminOnly?: boolean }> = [
  { label: 'Home — Complex Overview & House Totals', to: '/' },
  { label: 'Water Usage & Limits', to: '/water-usage', sectionKey: 'waterUsage' },
  { label: 'Scheduled Valves & WLC Control', to: '/schedules', sectionKey: 'schedules', adminOnly: true },
  { label: 'Live Operations — Dual-Tank SCADA', to: '/operations', adminOnly: true },
  { label: 'Energy Monitoring — Voltage, Power & kWh', to: '/energy', sectionKey: 'energy', adminOnly: true },
  { label: 'Equipment Inventory & Nodes', to: '/equipment', sectionKey: 'equipment', adminOnly: true },
  { label: 'Add / Pair Device', to: '/pair-device', sectionKey: 'pairDevice', adminOnly: true },
  { label: 'Alerts & Warnings', to: '/alerts', sectionKey: 'alerts' },
  { label: 'Analytics — Water & Energy Efficiency', to: '/analytics', sectionKey: 'analytics', adminOnly: true },
  { label: 'Reports & Violation Notices', to: '/reports', sectionKey: 'reports' },
  { label: 'Settings', to: '/settings' },
  { label: 'Service Personnel — Admin Control & Hardware Policy', to: '/mod', adminOnly: true },
];

export const CommandPalette: React.FC = () => {
  const navigate = useNavigate();
  const { commandPaletteOpen, setCommandPaletteOpen, equipment, projects, modConfig, userTier } = useApp();
  const isAdmin = userTier === 'Admin';
  const [query, setQuery] = useState('');

  const closePalette = () => {
    setQuery('');
    setCommandPaletteOpen(false);
  };

  useEffect(() => {
    if (!commandPaletteOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setQuery('');
        setCommandPaletteOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [commandPaletteOpen, setCommandPaletteOpen]);

  const results = useMemo(() => {
    const q = query.trim().toLowerCase();
    const pages = PAGE_ENTRIES.filter(
      (p) =>
        (!p.adminOnly || isAdmin) &&
        (!p.sectionKey || !modConfig.disabledSections[p.sectionKey]) &&
        p.label.toLowerCase().includes(q)
    ).map((p) => ({
      id: p.to,
      title: p.label,
      subtitle: 'Page',
      to: p.to,
      kind: 'page' as const,
    }));

    const eq = (isAdmin ? equipment : [])
      .filter(
        (e) =>
          e.name.toLowerCase().includes(q) ||
          e.id.toLowerCase().includes(q) ||
          e.type.toLowerCase().includes(q) ||
          e.location.toLowerCase().includes(q)
      )
      .map((e) => ({
        id: e.id,
        title: `${e.id} — ${e.name}`,
        subtitle: `${e.type} · ${e.location}`,
        to: `/equipment/${e.id}`,
        kind: 'equipment' as const,
      }));

    const prj = projects
      .filter(
        (p) =>
          p.name.toLowerCase().includes(q) ||
          p.location.toLowerCase().includes(q) ||
          p.owner.toLowerCase().includes(q)
      )
      .map((p) => ({
        id: p.id,
        title: `${p.id} — ${p.name}`,
        subtitle: `Project · ${p.location}`,
        to: '/water-usage',
        kind: 'project' as const,
      }));

    return [...pages.slice(0, 5), ...eq.slice(0, 5), ...prj.slice(0, 3)];
  }, [equipment, isAdmin, modConfig.disabledSections, projects, query]);

  const handleSelect = (to: string) => {
    closePalette();
    navigate(to);
  };

  return (
    <AnimatePresence>
      {commandPaletteOpen && (
        <div className="fixed inset-0 z-50 flex items-start justify-center pt-[12vh] px-4">
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.14 }}
            onClick={closePalette}
            className="fixed inset-0 bg-[#26343A]/25 backdrop-blur-[1px]"
          />
          <motion.div
            initial={{ opacity: 0, y: -8, scale: 0.99 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -8, scale: 0.99 }}
            transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
            className="relative z-10 w-full max-w-xl overflow-hidden rounded-lg border border-[#E3E9E4] bg-white shadow-xl"
          >
            <div className="flex items-center gap-2.5 border-b border-[#E3E9E4] px-3.5 py-3">
              <Search className="h-4 w-4 text-[#74817B]" />
              <input
                autoFocus
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && results.length > 0) {
                    handleSelect(results[0].to);
                  }
                }}
                placeholder="Jump to page, equipment ID, motor, tank, or project…"
                className="w-full bg-transparent text-sm text-[#26343A] placeholder:text-[#74817B] focus:outline-none"
              />
              <kbd className="rounded border border-[#E3E9E4] bg-[#F6F8F6] px-1.5 py-0.5 font-mono text-[10px] text-[#74817B]">
                ESC
              </kbd>
            </div>

            <div className="max-h-80 overflow-y-auto p-1.5">
              {results.length === 0 ? (
                <div className="py-8 text-center text-xs text-[#74817B]">
                  No matching pages, equipment, or projects found.
                </div>
              ) : (
                results.map((item) => (
                  <button
                    key={`${item.kind}-${item.id}`}
                    type="button"
                    onClick={() => handleSelect(item.to)}
                    className="flex w-full items-center justify-between rounded-md px-3 py-2 text-left transition-colors hover:bg-[#F1F4F1]"
                  >
                    <div className="flex min-w-0 items-center gap-2.5">
                      {item.kind === 'equipment' ? (
                        <Cpu className="h-4 w-4 shrink-0 text-[#4E9B2A]" />
                      ) : item.kind === 'project' ? (
                        <FolderKanban className="h-4 w-4 shrink-0 text-[#D1602D]" />
                      ) : item.to === '/operations' ? (
                        <Activity className="h-4 w-4 shrink-0 text-[#4E9B2A]" />
                      ) : (
                        <LayoutGrid className="h-4 w-4 shrink-0 text-[#74817B]" />
                      )}
                      <div className="min-w-0">
                        <p className="truncate text-xs font-medium text-[#26343A]">{item.title}</p>
                        <p className="truncate text-[11px] text-[#74817B]">{item.subtitle}</p>
                      </div>
                    </div>
                    <ArrowRight className="h-3.5 w-3.5 shrink-0 text-[#9AA69F]" />
                  </button>
                ))
              )}
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
};
