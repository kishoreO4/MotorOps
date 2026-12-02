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
  const tipContent = infoText ?? subtitle;
  return (
    <div className="rounded-xl border border-[#2D6E15]/30 bg-gradient-to-r from-[#21570E] via-[#3A841E] to-[#5CA630] px-3 py-2.5 shadow-[0_4px_14px_rgba(33,87,14,0.16)] sm:px-4 sm:py-3">
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="min-w-0">
          {eyebrow && (
            <span className="inline-flex items-center rounded-md border border-white/30 bg-white/15 px-2 py-0.5 font-mono text-[10px] font-bold uppercase tracking-wider text-white">
              {eyebrow}
            </span>
          )}
          <div className="mt-0.5 flex items-center gap-2">
            <h1 className="text-lg font-extrabold tracking-tight text-white drop-shadow-[0_1px_1px_rgba(0,0,0,0.18)] sm:text-[22px]">
              {title}
            </h1>
            {tipContent && (
              <InfoTip title={infoTitle ?? title} content={tipContent} variant="onDark" />
            )}
          </div>
        </div>

        {right && (
          <div className="flex flex-wrap items-center gap-2 [&_a]:no-underline [&_button]:shadow-sm [&_select]:shadow-sm">
            {right}
          </div>
        )}
      </div>
    </div>
  );
};
