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
    <div className="flex flex-1 flex-col space-y-2.5 sm:space-y-3">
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

      <section className="flex flex-1 flex-col overflow-hidden rounded-lg border border-[#D4E2CF] bg-white shadow-[0_1px_4px_rgba(38,52,58,0.04)]">
        <div className="gsv-section-head flex items-center justify-between px-4 py-2.5">
          <h2 className="gsv-heading">Reports &amp; Notices ({reports.length})</h2>
        </div>

        <div className="flex flex-1 flex-col p-3 sm:p-3.5">
          {reports.length === 0 ? (
            <div className="flex flex-1 items-center justify-center rounded-md border border-dashed border-[#C8DFBD] bg-[#FAFBF9] px-3 py-6 text-center text-xs text-[#74817B]">
              No reports or violation notices recorded yet.
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-3.5 md:grid-cols-2">
              {reports.map((r) => (
                <div
                  key={r.id}
                  className={`flex flex-col justify-between rounded-lg border border-t-[3px] p-4 ${
                    r.status === 'Action Required'
                      ? 'border-[#F0CFC0] border-t-[#D1602D] bg-[#FCEFE8]/35'
                      : 'border-[#DCE5DA] border-t-[#4E9B2A] bg-[#FAFBF9]'
                  }`}
                >
                  <div>
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        {r.type === 'Excess Usage Notice' && (
                          <FileWarning className="h-4 w-4 shrink-0 text-[#D1602D]" />
                        )}
                        <p className="truncate text-sm font-bold text-[#1E2B30]">{r.title}</p>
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
                    <p className="mt-1 font-mono text-[10.5px] text-[#74817B]">
                      {r.id} · {r.type} · {r.date}
                    </p>
                    <p className="mt-2 text-xs text-[#55625C]">{r.equipmentScope}</p>
                    {r.summary && <p className="mt-1 text-xs text-[#26343A]">{r.summary}</p>}
                  </div>

                  <div className="mt-3 flex justify-end border-t border-[#E6ECE5] pt-2.5">
                    <Button size="sm" variant="secondary" onClick={() => handleExportReport(r)}>
                      <Download className="h-3.5 w-3.5" />
                      Export CSV
                    </Button>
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
