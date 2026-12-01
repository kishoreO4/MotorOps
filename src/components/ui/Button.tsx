import React from 'react';

type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'warning';
type ButtonSize = 'sm' | 'md';

interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  children: React.ReactNode;
}

const VARIANT_CLASSES: Record<ButtonVariant, string> = {
  primary:
    'bg-gradient-to-b from-[#54A72E] to-[#468E25] text-white border-[#3F8220] shadow-[0_1px_2px_rgba(38,52,58,0.14),inset_0_1px_0_rgba(255,255,255,0.18)] hover:from-[#499327] hover:to-[#3C7B1F] focus-visible:ring-[#4E9B2A]/35',
  secondary:
    'bg-white text-[#26343A] border-[#D4DFD5] shadow-[0_1px_2px_rgba(38,52,58,0.05)] hover:bg-[#F5FAF3] hover:border-[#4E9B2A]/70 focus-visible:ring-[#26343A]/15',
  ghost:
    'bg-transparent text-[#55625C] border-transparent hover:bg-[#EAF4E4]/75 hover:text-[#26343A] focus-visible:ring-[#26343A]/15',
  danger:
    'bg-gradient-to-b from-[#D22E26] to-[#B8241C] text-white border-[#9E1E17] shadow-[0_1px_2px_rgba(200,40,32,0.18),inset_0_1px_0_rgba(255,255,255,0.14)] hover:from-[#BA261E] hover:to-[#A01D16] focus-visible:ring-[#C82820]/35',
  warning:
    'bg-[#FCEFE8] text-[#B04B20] border-[#EDC8B6] shadow-[0_1px_2px_rgba(209,96,45,0.08)] hover:bg-[#F8E2D6] focus-visible:ring-[#D1602D]/25',
};

const SIZE_CLASSES: Record<ButtonSize, string> = {
  sm: 'h-8 px-3 text-xs gap-1.5',
  md: 'h-9 px-3.5 text-[13px] gap-2',
};

export const Button: React.FC<ButtonProps> = ({
  variant = 'secondary',
  size = 'md',
  className = '',
  children,
  ...rest
}) => {
  return (
    <button
      className={`inline-flex cursor-pointer items-center justify-center whitespace-nowrap rounded-lg border font-medium tracking-[-0.005em] transition-all duration-150 active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 disabled:cursor-not-allowed disabled:opacity-50 ${VARIANT_CLASSES[variant]} ${SIZE_CLASSES[size]} ${className}`}
      {...rest}
    >
      {children}
    </button>
  );
};
