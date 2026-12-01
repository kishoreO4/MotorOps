import React from 'react';
import { Download, FileWarning } from 'lucide-react';
import { useApp } from '../app/AppContext';
import { Badge } from '../components/ui/Badge';
import { Button } from '../components/ui/Button';
import { PageHeader } from '../components/ui/PageHeader';
import type { ReportItem } from '../types/domain';

export const ReportsPage: React.FC = () => {
  const { reports, scadaSystems, pushToast } = useApp();

  const handleExportReport = (report: ReportItem) => {
    const rows: string[] = [
      'ReportID,Title,Type,Date,Scope,Status,Detail',
      `"${report.id}","${report.title}","${report.type}","${report.date}","${report.equipmentScope}","${report.status}","${report.summary ?? ''}"`,
    ];

    if (report.id === 'RPT-BAL-ALL') {
      rows.push('');
      rows.push('Block,House,Floor,TotalConsumed_L,ShortWindow_L,AssignedLimit_L,CutoffActive,BlockDaily_kWh');
      for (const blk of Object.values(scadaSystems)) {
        for (const h of blk.destinationTank.floorUsers) {
          rows.push(
            `"${blk.blockCode} Block","${h.userName}","${h.floorLabel}",${h.dailyLiters},${h.shortWindowLiters},${h.assignedLimitLiters ?? 'NONE'},${h.cutoffActive},${blk.energy.dailyEnergyKwh}`
          );
        }
      }
    } else if (report.metricsSnapshot) {
      rows.push('');
      rows.push('Metric,Value');
      for (const [k, v] of Object.entries(report.metricsSnapshot)) {
        rows.push(`"${k}","${v}"`);
      }
    }

    const blob = new Blob([rows.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${report.id}.csv`;
    link.click();
    URL.revokeObjectURL(url);

    pushToast({
      title: `Exported ${report.id}.csv`,
      description: 'Downloaded live measured report data.',
      variant: 'success',
    });
  };

  const noticeReports = reports.filter((r) => r.type === 'Excess Usage Notice');

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow="Records"
        title="Quota Reports & Balance Logs"
        subtitle="Violation notices & exportable CSV balances."
        infoTitle="Automated Violation Reports"
        infoText="When a house draws >120 L inside a short period, an Excess Usage Notice is created automatically here with burst volume and assigned cutoff cap."
        right={
          <Badge tone={noticeReports.length > 0 ? 'orange' : 'green'} dot>
            {noticeReports.length} Excess Notices
          </Badge>
        }
      />

      <div className="overflow-hidden rounded-lg border border-[#E3E9E4] bg-white">
        <div className="divide-y divide-[#EEF2EE] md:hidden">
          {reports.length === 0 ? (
            <div className="px-4 py-8 text-center text-xs text-[#74817B]">
              No reports or violation notices recorded yet.
            </div>
          ) : (
            reports.map((r) => (
              <div key={`m-${r.id}`} className="space-y-2 p-3 text-xs">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="font-semibold text-[#26343A]">{r.title}</p>
                    <p className="font-mono text-[10.5px] text-[#74817B]">
                      {r.id} · {r.date}
                    </p>
                  </div>
                  <Badge
                    tone={
                      r.status === 'Action Required'
                        ? 'orange'
                        : r.status === 'Ready'
                          ? 'green'
                          : 'neutral'
                    }
                    dot
                  >
                    {r.status}
                  </Badge>
                </div>
                <p className="text-[11px] text-[#55625C]">{r.equipmentScope}</p>
                <div className="flex justify-end">
                  <Button size="sm" variant="secondary" onClick={() => handleExportReport(r)}>
                    <Download className="h-3.5 w-3.5" />
                    Export CSV
                  </Button>
                </div>
              </div>
            ))
          )}
        </div>
        <div className="hidden overflow-x-auto md:block">
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-[#E3E9E4] bg-[#FAFBF9] text-[10.5px] font-semibold uppercase tracking-wider text-[#74817B] [&_th]:whitespace-nowrap">
                <th className="px-4 py-2.5">Report</th>
                <th className="px-4 py-2.5">Type</th>
                <th className="px-4 py-2.5">Date</th>
                <th className="px-4 py-2.5">Scope</th>
                <th className="px-4 py-2.5">Status</th>
                <th className="px-4 py-2.5 text-right">Export</th>
              </tr>
            </thead>
          <tbody className="divide-y divide-[#EEF2EE]">
            {reports.length === 0 ? (
              <tr>
                <td colSpan={6} className="px-4 py-8 text-center text-xs text-[#74817B]">
                  No reports or violation notices recorded yet.
                </td>
              </tr>
            ) : (
              reports.map((r) => (
              <tr key={r.id} className="hover:bg-[#FAFBF9]">
                <td className="px-4 py-3">
                  <div className="flex items-center gap-2">
                    {r.type === 'Excess Usage Notice' && (
                      <FileWarning className="h-3.5 w-3.5 shrink-0 text-[#D1602D]" />
                    )}
                    <p className="font-medium text-[#26343A]">{r.title}</p>
                  </div>
                  <p className="mt-0.5 font-mono text-[10.5px] text-[#74817B]">
                    {r.id} · {r.summary ?? r.fileSize}
                  </p>
                </td>
                <td className="px-4 py-3 text-[#55625C]">{r.type}</td>
                <td className="px-4 py-3 font-mono text-[11px] text-[#74817B]">{r.date}</td>
                <td className="px-4 py-3 font-mono text-[11px] text-[#26343A]">
                  {r.equipmentScope}
                </td>
                <td className="px-4 py-3">
                  <Badge
                    tone={
                      r.status === 'Action Required'
                        ? 'orange'
                        : r.status === 'Ready'
                          ? 'green'
                          : 'neutral'
                    }
                    dot
                  >
                    {r.status}
                  </Badge>
                </td>
                <td className="px-4 py-3 text-right">
                  <Button size="sm" variant="secondary" onClick={() => handleExportReport(r)}>
                    <Download className="h-3.5 w-3.5" />
                    Export CSV
                  </Button>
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
