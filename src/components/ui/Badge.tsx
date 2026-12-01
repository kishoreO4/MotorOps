import React from 'react';

type BadgeTone = 'neutral' | 'green' | 'orange' | 'red' | 'yellow' | 'charcoal';

const TONE_CLASSES: Record<BadgeTone, string> = {
  neutral: 'bg-[#F1F4F1] text-[#55625C] border-[#DCE3DD]',
  green: 'bg-[#EAF4E4] text-[#3C7B1F] border-[#C8DFBD]',
  orange: 'bg-[#FCEFE8] text-[#B04B20] border-[#F0CFC0]',
  red: 'bg-[#FDECEA] text-[#A82019] border-[#F3C4C1]',
  yellow: 'bg-[#F5F8E1] text-[#667711] border-[#DDE4A8]',
  charcoal: 'bg-[#26343A] text-white border-[#26343A]',
};

interface BadgeProps {
  tone?: BadgeTone;
  dot?: boolean;
  children: React.ReactNode;
  className?: string;
}

export const Badge: React.FC<BadgeProps> = ({
  tone = 'neutral',
  dot = false,
  children,
  className = '',
}) => {
  const dotColor =
    tone === 'green'
      ? 'bg-[#4E9B2A]'
      : tone === 'orange'
        ? 'bg-[#D1602D]'
        : tone === 'red'
          ? 'bg-[#C82820]'
          : tone === 'yellow'
            ? 'bg-[#B8B71D]'
            : 'bg-[#74817B]';

  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 text-[11px] font-medium tracking-tight ${TONE_CLASSES[tone]} ${className}`}
    >
      {dot && <span className={`h-1.5 w-1.5 rounded-full ${dotColor}`} />}
      {children}
    </span>
  );
};
