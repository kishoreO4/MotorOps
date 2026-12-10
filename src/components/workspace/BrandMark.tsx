import React from 'react';

interface BrandMarkProps {
  collapsed?: boolean;
  size?: 'sm' | 'lg';
}

export const BrandMark: React.FC<BrandMarkProps> = ({ collapsed = false, size = 'sm' }) => {
  const iconBox = collapsed ? 'h-10 w-10' : size === 'lg' ? 'h-14 w-14' : 'h-12 w-12';
  const imgDim = collapsed ? 'h-7 w-7' : size === 'lg' ? 'h-11 w-11' : 'h-10 w-10';

  return (
    <div className={`flex items-center overflow-hidden ${collapsed ? 'justify-center' : 'gap-3'}`}>
      <div
        className={`flex ${iconBox} shrink-0 items-center justify-center rounded-xl border border-[#9ECC8D] bg-gradient-to-br from-white via-[#F5FBF2] to-[#DFF0D7] p-1 shadow-[0_2px_6px_rgba(38,52,58,0.12)]`}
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
              className={`truncate font-extrabold tracking-tight text-[#142611] ${
                size === 'lg' ? 'text-xl' : 'text-[18px]'
              }`}
            >
              MotorOps
            </span>
          </div>
          <p
            className={`truncate font-bold text-[#D1602D] ${
              size === 'lg' ? 'text-xs' : 'text-[11.5px]'
            }`}
          >
            Electrical Enterprises
          </p>
        </div>
      )}
    </div>
  );
};
