import { useId, forwardRef } from 'react';
import { cn } from '../lib/utils';

export const FloatingLabelSelect = forwardRef(function FloatingLabelSelect({
  label,
  value,
  onChange,
  options = [],
  required = false,
  className = '',
  isHighlighted = false
}, ref) {
  const id = useId();
  const displayValue = value === null || value === undefined ? '' : value;

  return (
    <div className={cn(
      'group relative w-full',
      isHighlighted && 'animate-field-highlight',
      className
    )}>
      <label
        htmlFor={id}
        className='origin-start text-muted-foreground group-focus-within:text-foreground has-[+select:not(:placeholder-shown)]:text-foreground absolute top-1/2 block -translate-y-1/2 cursor-text px-2 text-sm transition-all group-focus-within:pointer-events-none group-focus-within:top-0 group-focus-within:cursor-default group-focus-within:text-xs group-focus-within:font-medium has-[+select:not(:placeholder-shown)]:pointer-events-none has-[+select:not(:placeholder-shown)]:top-0 has-[+select:not(:placeholder-shown)]:cursor-default has-[+select:not(:placeholder-shown)]:text-xs has-[+select:not(:placeholder-shown)]:font-medium z-10'
      >
        <span className='bg-transparent px-1'>
          {label}
          {required && <span className="text-red-500 ml-0.5">*</span>}
        </span>
      </label>
      <select
        ref={ref}
        id={id}
        value={displayValue}
        onChange={(e) => onChange(e.target.value)}
        className={cn(
          'flex h-9 w-full rounded-md border border-input bg-white/50 px-3 py-1 text-sm shadow-sm transition-colors file:border-0 file:bg-transparent file:text-sm file:font-medium placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-0 focus-visible:border-gray-400 disabled:cursor-not-allowed disabled:opacity-50 focus:bg-white appearance-none',
          isHighlighted && 'ring-2 ring-blue-500 ring-offset-2'
        )}
        placeholder=" "
      >
        <option value="" disabled hidden></option>
        {options.map((opt) => (
          <option key={opt} value={opt}>
            {opt.charAt(0).toUpperCase() + opt.slice(1)}
          </option>
        ))}
      </select>
      <div className="pointer-events-none absolute inset-y-0 right-0 flex items-center px-2 text-gray-500">
        <svg className="h-4 w-4 fill-current" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20">
          <path d="M9.293 12.95l.707.707L15.657 8l-1.414-1.414L10 10.828 5.757 6.586 4.343 8z" />
        </svg>
      </div>
    </div>
  );
});