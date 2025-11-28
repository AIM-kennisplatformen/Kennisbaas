import { useId, forwardRef } from 'react';
import { Input } from '@/components/ui/input';
import { cn } from '../lib/utils';

export const FloatingLabelInput = forwardRef(function FloatingLabelInput({
  label,
  value,
  onChange,
  type = 'text',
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
        className='origin-start text-muted-foreground group-focus-within:text-foreground has-[+input:not(:placeholder-shown)]:text-foreground absolute top-1/2 block -translate-y-1/2 cursor-text px-2 text-sm transition-all group-focus-within:pointer-events-none group-focus-within:top-0 group-focus-within:cursor-default group-focus-within:text-xs group-focus-within:font-medium has-[+input:not(:placeholder-shown)]:pointer-events-none has-[+input:not(:placeholder-shown)]:top-0 has-[+input:not(:placeholder-shown)]:cursor-default has-[+input:not(:placeholder-shown)]:text-xs has-[+input:not(:placeholder-shown)]:font-medium z-10'
      >
        <span className='bg-transparent px-1'>
          {label}
          {required && <span className="text-red-500 ml-0.5">*</span>}
        </span>
      </label>
      <Input
        ref={ref}
        id={id}
        type={type}
        value={displayValue}
        onChange={(e) => onChange(e.target.value)}
        placeholder=" "
        className={cn(
          'bg-white/50 focus:bg-white transition-colors focus-visible:ring-0 focus-visible:border-gray-400',
          isHighlighted && 'ring-2 ring-blue-500 ring-offset-2'
        )}
      />
    </div>
  );
});