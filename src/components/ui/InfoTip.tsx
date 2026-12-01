import React, { useEffect, useRef, useState } from 'react';
import { Info, X } from 'lucide-react';

interface InfoTipProps {
  title: string;
  content: string;
  align?: 'left' | 'right';
  variant?: 'light' | 'onDark';
}

export const InfoTip: React.FC<InfoTipProps> = ({
  title,
  content,
  align = 'left',
  variant = 'light',
}) => {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDocClick = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onDocClick);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDocClick);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  return (
    <div ref={wrapRef} className="relative inline-flex items-center">
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          setOpen((v) => !v);
        }}
        aria-label={`Show info: ${title}`}
        aria-expanded={open}
        className={`inline-flex h-5 w-5 cursor-pointer items-center justify-center rounded-full border transition-colors ${
          variant === 'onDark'
            ? open
              ? 'border-white bg-white text-[#245C10]'
              : 'border-white/50 bg-white/20 text-white hover:bg-white/30'
            : open
              ? 'border-[#4E9B2A] bg-[#4E9B2A] text-white'
              : 'border-[#C8DFBD] bg-[#F2F8EE] text-[#3C7B1F] hover:border-[#4E9B2A] hover:bg-[#EAF4E4]'
        }`}
      >
        <Info className="h-3 w-3" />
      </button>

      {open && (
        <div
          role="dialog"
          aria-label={title}
          className={`absolute top-7 z-50 w-64 max-w-[82vw] sm:w-72 rounded-xl border border-[#C8DFBD] bg-white p-3.5 text-left shadow-lg ${
            align === 'right' ? 'right-0' : 'left-0'
          }`}
        >
          <div className="flex items-start justify-between gap-2">
            <p className="text-xs font-semibold text-[#1E2B30]">{title}</p>
            <button
              type="button"
              onClick={() => setOpen(false)}
              aria-label="Close info"
              className="rounded p-0.5 text-[#74817B] hover:bg-[#F1F5F0] hover:text-[#1E2B30]"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
          <p className="mt-1.5 text-[11.5px] leading-relaxed text-[#55625C]">{content}</p>
        </div>
      )}
    </div>
  );
};
