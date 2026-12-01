import React from 'react';

interface BrandMarkProps {
  collapsed?: boolean;
  size?: 'sm' | 'lg';
}

export const BrandMark: React.FC<BrandMarkProps> = ({ collapsed = false, size = 'sm' }) => {
  const iconBox = size === 'lg' ? 'h-12 w-12' : 'h-8 w-8';
  const imgDim = size === 'lg' ? 'h-10 w-10' : 'h-6 w-6';

  return (
    <div className="flex items-center gap-2.5 overflow-hidden">
      <div
        className={`flex ${iconBox} shrink-0 items-center justify-center rounded-md border border-[#D4E2D0] bg-white/95 p-0.5 shadow-[0_1px_2px_rgba(38,52,58,0.06)]`}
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
              className={`truncate font-semibold tracking-tight text-[#26343A] ${
                size === 'lg' ? 'text-lg' : 'text-[13.5px]'
              }`}
            >
              MotorOps
            </span>
          </div>
          <p
            className={`truncate font-medium text-[#D1602D] ${
              size === 'lg' ? 'text-xs' : 'text-[10.5px]'
            }`}
          >
            Electrical Enterprises
          </p>
        </div>
      )}
    </div>
  );
};
