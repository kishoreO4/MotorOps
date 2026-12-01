import React from 'react';
import { InfoTip } from './InfoTip';

interface PageHeaderProps {
  eyebrow?: string;
  title: string;
  subtitle?: string;
  infoTitle?: string;
  infoText?: string;
  right?: React.ReactNode;
}

export const PageHeader: React.FC<PageHeaderProps> = ({
  eyebrow,
  title,
  subtitle,
  infoTitle,
  infoText,
  right,
}) => {
  return (
    <div className="rounded-xl border border-[#CBE0C4] border-l-4 border-l-[#4E9B2A] bg-gradient-to-r from-[#EAF5E4] via-[#F6FBF3] to-white px-5 py-4 shadow-[0_2px_8px_rgba(38,52,58,0.05)]">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="min-w-0">
          {eyebrow && (
            <span className="inline-flex items-center rounded-md border border-[#C8DFBD] bg-white/90 px-2 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-wider text-[#3C7B1F]">
              {eyebrow}
            </span>
          )}
          <div className="mt-1 flex items-center gap-2">
            <h1 className="text-xl font-bold tracking-tight text-[#1B2A2F] sm:text-[22px]">
              {title}
            </h1>
            {infoText && <InfoTip title={infoTitle ?? title} content={infoText} />}
          </div>
          {subtitle && (
            <p className="mt-1 text-xs text-[#5E6D66]">{subtitle}</p>
          )}
        </div>

        {right && <div className="flex flex-wrap items-center gap-2.5">{right}</div>}
      </div>
    </div>
  );
};
