import { useAtomValue } from 'jotai';

import { Hint } from './Hint';
import { hiddenNeighboursAtomFamily, neighbourRevealActionAtom, revealedNeighboursAtomFamily } from '../store/searchAtoms';

/**
 * The badge temporarily reveals or hides related concepts excluded by the filter.
 *
 * It sits outside the card's measured box (absolutely positioned on the corner of the card's wrapper), so card
 * heights and handles do not change. The card reads only its own list through `hiddenNeighboursAtomFamily`.
 */
export function HiddenNeighboursBadge({ id }) {
  const sourceId = String(id);
  const hidden = useAtomValue(hiddenNeighboursAtomFamily(sourceId));
  const revealed = useAtomValue(revealedNeighboursAtomFamily(sourceId));
  const { setNeighbourReveal } = useAtomValue(neighbourRevealActionAtom);
  const expanded = revealed.length > 0;
  const count = expanded ? revealed.length : hidden.length;
  if (count === 0) return null;
  const label = `${expanded ? 'hide' : 'reveal'} ${count}`;
  // The click must not select, open or drag the card underneath.
  const keepToTheBadge = (event) => event.stopPropagation();
  return (
    <Hint label={expanded ? 'Hide the related concepts this badge revealed' : 'Show related concepts hidden by the filter'} describes>
      <button
        type="button"
        aria-expanded={expanded}
        data-testid="hidden-neighbours"
        className="nodrag nopan absolute right-0 top-2 z-10 translate-x-1/2 -translate-y-1/2 cursor-pointer rounded-full border border-slate-400 bg-background px-2 text-[10px] font-semibold leading-4 whitespace-nowrap tabular-nums text-slate-600 shadow-sm hover:bg-slate-100 focus-visible:outline-2 focus-visible:outline-sky-500 dark:text-slate-300 dark:hover:bg-slate-800"
        onPointerDown={keepToTheBadge}
        onPointerMove={keepToTheBadge}
        onMouseDown={keepToTheBadge}
        onDoubleClick={keepToTheBadge}
        onClick={(event) => {
          event.stopPropagation();
          setNeighbourReveal(sourceId, expanded ? null : hidden);
        }}
      >
        {label}
      </button>
    </Hint>
  );
}
