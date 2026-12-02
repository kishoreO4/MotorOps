import React from 'react';
import { ChevronDown } from 'lucide-react';

type SelectSize = 'sm' | 'md';

interface SelectProps extends Omit<React.SelectHTMLAttributes<HTMLSelectElement>, 'size'> {
  size?: SelectSize;
  wrapperClassName?: string;
}

const SIZE_CLASSES: Record<SelectSize, string> = {
  sm: 'py-[5px] pl-3 pr-8 text-xs leading-5',
  md: 'py-[7px] pl-3 pr-8 text-xs leading-5',
};

/** Vertically centered dropdown selector with consistent cross-browser chevron styling. */
export const Select: React.FC<SelectProps> = ({
  size = 'sm',
  wrapperClassName = '',
  className = '',
  children,
  ...rest
}) => {
  return (
    <div className={`relative inline-flex items-center ${wrapperClassName}`}>
      <select
        className={`gsv-select w-full cursor-pointer rounded-md border border-[#DCE3DD] bg-white font-medium text-[#26343A] transition-colors focus:border-[#4E9B2A] focus:outline-none disabled:cursor-not-allowed disabled:opacity-50 ${SIZE_CLASSES[size]} ${className}`}
        {...rest}
      >
        {children}
      </select>
      <ChevronDown
        aria-hidden="true"
        className="pointer-events-none absolute right-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#55625C]"
      />
    </div>
  );
};
