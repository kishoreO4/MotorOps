import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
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
  const btnRef = useRef<HTMLButtonElement>(null);
  const popRef = useRef<HTMLDivElement>(null);
  const closeTimerRef = useRef<number | null>(null);
  const [coords, setCoords] = useState<{ top: number; left: number; width: number }>({
    top: 0,
    left: 12,
    width: 272,
  });

  const clearCloseTimer = () => {
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  };

  const scheduleClose = () => {
    clearCloseTimer();
    closeTimerRef.current = window.setTimeout(() => setOpen(false), 160);
  };

  const updatePosition = useCallback(() => {
    const btn = btnRef.current;
    if (!btn) return;
    const rect = btn.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const margin = 12;
    const width = Math.min(288, vw - margin * 2);

    let left = align === 'right' ? rect.right - width : rect.left;
    // Clamp horizontally inside viewport so tooltip never clips off left/right edges
    left = Math.max(margin, Math.min(left, vw - width - margin));

    const popHeight = popRef.current?.offsetHeight ?? 120;
    let top = rect.bottom + 8;
    if (top + popHeight > vh - margin && rect.top - popHeight - 8 >= margin) {
      top = rect.top - popHeight - 8;
    }
    setCoords({ top, left, width });
  }, [align]);

  useLayoutEffect(() => {
    if (!open) return;
    updatePosition();
  }, [open, updatePosition]);

  useEffect(() => {
    if (!open) return;
    const onDocClick = (e: MouseEvent) => {
      const target = e.target as Node;
      if (
        btnRef.current &&
        !btnRef.current.contains(target) &&
        popRef.current &&
        !popRef.current.contains(target)
      ) {
        setOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    const onReposition = () => updatePosition();
    document.addEventListener('mousedown', onDocClick);
    document.addEventListener('keydown', onKey);
    window.addEventListener('resize', onReposition);
    window.addEventListener('scroll', onReposition, true);
    return () => {
      document.removeEventListener('mousedown', onDocClick);
      document.removeEventListener('keydown', onKey);
      window.removeEventListener('resize', onReposition);
      window.removeEventListener('scroll', onReposition, true);
    };
  }, [open, updatePosition]);

  useEffect(() => () => clearCloseTimer(), []);

  return (
    <div
      className="relative inline-flex shrink-0 items-center"
      onMouseEnter={() => {
        clearCloseTimer();
        setOpen(true);
      }}
      onMouseLeave={scheduleClose}
    >
      <button
        ref={btnRef}
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          clearCloseTimer();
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

      {open &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={popRef}
            role="dialog"
            aria-label={title}
            onMouseEnter={clearCloseTimer}
            onMouseLeave={scheduleClose}
            style={{
              position: 'fixed',
              top: coords.top,
              left: coords.left,
              width: coords.width,
              zIndex: 9999,
            }}
            className="rounded-xl border border-[#C8DFBD] bg-white p-3.5 text-left shadow-xl"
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
          </div>,
          document.body
        )}
    </div>
  );
};
