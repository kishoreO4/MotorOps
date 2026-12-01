import React from 'react';

interface BrandMarkProps {
  collapsed?: boolean;
  size?: 'sm' | 'lg';
}

export const BrandMark: React.FC<BrandMarkProps> = ({ collapsed = false, size = 'sm' }) => {
  const iconBox = size === 'lg' ? 'h-12 w-12' : 'h-10 w-10';
  const imgDim = size === 'lg' ? 'h-10 w-10' : 'h-8 w-8';

  return (
    <div className="flex items-center gap-2.5 overflow-hidden">
      <div
        className={`flex ${iconBox} shrink-0 items-center justify-center rounded-lg border border-[#C6DFBB] bg-gradient-to-br from-white to-[#F0F7EC] p-0.5 shadow-[0_1px_3px_rgba(38,52,58,0.08)]`}
      >
        <img
          src="./gsv-logo.png"
          alt="MotorOps GSV shield logo"
          className={`${imgDim} object-contain`}
        />
      </div>
      {!collapsed && (
        <div className="min-w-0 leading-tight">
          <div className="flex items-center gap-1.5">
            <span
              className={`truncate font-bold tracking-tight text-[#1B2A2F] ${
                size === 'lg' ? 'text-lg' : 'text-[15px]'
              }`}
            >
              MotorOps
            </span>
          </div>
          <p
            className={`truncate font-semibold text-[#D1602D] ${
              size === 'lg' ? 'text-xs' : 'text-[11px]'
            }`}
          >
            Electrical Enterprises
          </p>
        </div>
      )}
    </div>
  );
};
