import { useAtomValue } from 'jotai';

import { Hint } from './Hint';
import { hiddenNeighboursAtomFamily, holdActionAtom } from '../store/searchAtoms';

/**
 * `+N` on the edge of a card whose related concepts the filter hides (design section 7). Clicking it holds them, so
 * they and their relations appear.
 *
 * It sits outside the card's measured box (absolutely positioned on the corner of the card's wrapper), so card
 * heights and handles do not change. The card reads only its own list through `hiddenNeighboursAtomFamily`.
 */
export function HiddenNeighboursBadge({ id }) {
  const ids = useAtomValue(hiddenNeighboursAtomFamily(String(id)));
  const { holdConcepts } = useAtomValue(holdActionAtom);
  if (ids.length === 0) return null;
  const label = `Show ${ids.length} hidden related ${ids.length === 1 ? 'concept' : 'concepts'}`;
  // The click must not select, open or drag the card underneath.
  const keepToTheBadge = (event) => event.stopPropagation();
  return (
    <Hint label={label} pointerOnly>
      <button
        type="button"
        aria-label={label}
        data-testid="hidden-neighbours"
        className="nodrag nopan absolute right-0 top-0 z-10 min-w-5 translate-x-1/2 -translate-y-1/2 cursor-pointer rounded-full border border-slate-400 bg-background px-1.5 text-[10px] font-semibold leading-4 tabular-nums text-slate-600 shadow-sm hover:bg-slate-100 focus-visible:outline-2 focus-visible:outline-sky-500 dark:text-slate-300 dark:hover:bg-slate-800"
        onPointerDown={keepToTheBadge}
        onPointerMove={keepToTheBadge}
        onMouseDown={keepToTheBadge}
        onDoubleClick={keepToTheBadge}
        onClick={(event) => {
          event.stopPropagation();
          holdConcepts(ids);
        }}
      >
        +{ids.length}
      </button>
    </Hint>
  );
}
