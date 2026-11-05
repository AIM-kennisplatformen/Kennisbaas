import { cn } from '@/lib/utils';
import { displayKeys, spokenKeys } from '@/utils/platform';

const TONES = {
  // On the dark tooltip surface.
  tooltip: 'border-white/25 bg-white/10 text-background',
  // On warm paper in the manual.
  paper: 'border-[#ddd5c8] bg-white text-stone-700 shadow-[0_1px_0_0_#ddd5c8]',
};

/**
 * A key combination as chips: ⌘ ⇧ K on a Mac, Ctrl Shift K elsewhere. Screen
 * readers get the combination spelled out ("Command Shift K") instead of the
 * symbols.
 */
export function Keys({ combo, tone = 'paper', className }) {
  return (
    <span className={cn('inline-flex items-center gap-0.5 whitespace-nowrap align-baseline', className)}>
      <span className="sr-only">{spokenKeys(combo)}</span>
      {displayKeys(combo).map((label, index) => (
        <kbd
          key={`${label}-${index}`}
          aria-hidden="true"
          className={cn(
            'inline-flex min-w-[1.375rem] items-center justify-center rounded-md border px-1 font-sans text-[11px] font-medium leading-[1.125rem]',
            TONES[tone],
          )}
        >
          {label}
        </kbd>
      ))}
    </span>
  );
}
