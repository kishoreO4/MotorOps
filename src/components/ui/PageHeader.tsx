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
    <div className="rounded-xl border border-[#2D6E15]/30 bg-gradient-to-r from-[#21570E] via-[#3A841E] to-[#5CA630] px-5 py-4.5 shadow-[0_6px_18px_rgba(33,87,14,0.18)]">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="min-w-0">
          {eyebrow && (
            <span className="inline-flex items-center rounded-md border border-white/30 bg-white/15 px-2.5 py-0.5 font-mono text-[10px] font-bold uppercase tracking-wider text-white">
              {eyebrow}
            </span>
          )}
          <div className="mt-1.5 flex items-center gap-2.5">
            <h1 className="text-2xl font-extrabold tracking-tight text-white drop-shadow-[0_1px_1px_rgba(0,0,0,0.18)] sm:text-[26px]">
              {title}
            </h1>
            {infoText && (
              <InfoTip title={infoTitle ?? title} content={infoText} variant="onDark" />
            )}
          </div>
          {subtitle && (
            <p className="mt-1 text-xs font-medium text-[#EBF7E4]">{subtitle}</p>
          )}
        </div>

        {right && (
          <div className="flex flex-wrap items-center gap-2.5 [&_button]:shadow-sm [&_a]:no-underline">
            {right}
          </div>
        )}
      </div>
    </div>
  );
};
