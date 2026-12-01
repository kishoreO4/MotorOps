import React, { useMemo, useState } from 'react';
import { FileText } from 'lucide-react';
import { DEMO_DOCUMENTS } from '../data/demoData';
import { Badge } from '../components/ui/Badge';
import { Button } from '../components/ui/Button';
import { DemoModeBanner } from '../components/ui/DemoModeBanner';
import { Modal } from '../components/ui/Modal';
import type { DocumentItem } from '../types/domain';

export const DocumentsPage: React.FC = () => {
  const [category, setCategory] = useState<'ALL' | DocumentItem['category']>('ALL');
  const [previewDoc, setPreviewDoc] = useState<DocumentItem | null>(null);

  const filtered = useMemo(
    () =>
      category === 'ALL'
        ? DEMO_DOCUMENTS
        : DEMO_DOCUMENTS.filter((d) => d.category === category),
    [category]
  );

  return (
    <div className="space-y-5">
      <DemoModeBanner />

      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-[#26343A]">Documents</h1>
          <p className="mt-1 text-xs text-[#74817B]">
            Engineering manuals, P&amp;ID references, wiring schedules, and SOPs (demo placeholders).
          </p>
        </div>

        <select
          aria-label="Filter documents by category"
          value={category}
          onChange={(e) => setCategory(e.target.value as 'ALL' | DocumentItem['category'])}
          className="h-8 rounded-md border border-[#DCE3DD] bg-white px-2.5 text-xs text-[#26343A] focus:border-[#4E9B2A] focus:outline-none"
        >
          <option value="ALL">All Categories</option>
          <option value="Wiring & P&ID">Wiring &amp; P&amp;ID</option>
          <option value="SOP">SOP</option>
          <option value="Technical Drawing">Technical Drawing</option>
          <option value="Manual">Manual</option>
        </select>
      </div>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        {filtered.map((doc) => (
          <div
            key={doc.id}
            className="flex flex-col justify-between rounded-lg border border-[#E3E9E4] bg-white p-4"
          >
            <div>
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 font-mono text-[11px] font-semibold text-[#55625C]">
                  <FileText className="h-3.5 w-3.5 text-[#4E9B2A]" />
                  {doc.id} · {doc.revision}
                </span>
                <Badge tone="neutral">{doc.category}</Badge>
              </div>
              <h2 className="mt-2 text-sm font-semibold text-[#26343A]">{doc.title}</h2>
              <p className="mt-1 text-xs text-[#74817B]">{doc.summary}</p>
            </div>
            <div className="mt-4 flex items-center justify-between border-t border-[#EEF2EE] pt-3 text-[11px] text-[#74817B]">
              <span className="font-mono">{doc.equipmentRef}</span>
              <Button size="sm" variant="secondary" onClick={() => setPreviewDoc(doc)}>
                Preview Info
              </Button>
            </div>
          </div>
        ))}
      </div>

      <Modal
        open={Boolean(previewDoc)}
        onClose={() => setPreviewDoc(null)}
        title={previewDoc?.title ?? ''}
        subtitle={
          previewDoc ? `${previewDoc.id} · ${previewDoc.revision} · ${previewDoc.fileType}` : undefined
        }
        footer={
          <Button size="sm" variant="secondary" onClick={() => setPreviewDoc(null)}>
            Close
          </Button>
        }
      >
        {previewDoc && (
          <div className="space-y-2 text-xs text-[#55625C]">
            <p>{previewDoc.summary}</p>
            <p className="rounded border border-[#EEF2EE] bg-[#FAFBF9] p-2.5 text-[11px] text-[#74817B]">
              Prototype Notice: Document metadata is a placeholder; file storage and PDF viewer
              integration will be added in Phase 2.
            </p>
          </div>
        )}
      </Modal>
    </div>
  );
};
