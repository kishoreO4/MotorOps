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
  title,
  infoTitle,
  infoText,
  right,
}) => {
  return (
    <div className="rounded-xl border border-[#2D6E15]/30 bg-gradient-to-r from-[#21570E] via-[#3A841E] to-[#5CA630] px-5 py-3.5 shadow-[0_6px_18px_rgba(33,87,14,0.16)]">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex min-w-0 items-center gap-2.5">
          <h1 className="text-xl font-extrabold tracking-tight text-white drop-shadow-[0_1px_1px_rgba(0,0,0,0.18)] sm:text-[23px]">
            {title}
          </h1>
          {infoText && (
            <InfoTip title={infoTitle ?? title} content={infoText} variant="onDark" />
          )}
        </div>

        {right && (
          <div className="flex flex-wrap items-center gap-2 [&_button]:shadow-sm [&_a]:no-underline">
            {right}
          </div>
        )}
      </div>
    </div>
  );
};
