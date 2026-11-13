import { Redo2, Undo2 } from 'lucide-react';

import { CMD_EDIT_REDO, CMD_EDIT_UNDO } from '../commands';
import { historyShortcutLabel, historyTooltip } from '../utils/graphHistoryText';
import { Button } from './ui/button';
import { Tooltip, TooltipContent, TooltipTrigger } from './ui/tooltip';

const DIRECTIONS = Object.freeze({
  undo: { command: CMD_EDIT_UNDO, Icon: Undo2 },
  redo: { command: CMD_EDIT_REDO, Icon: Redo2 },
});

function HistoryButton({ direction, label, canDo, editable, dispatch }) {
  const { command, Icon } = DIRECTIONS[direction];
  const tooltip = historyTooltip(direction, label, editable);
  const enabled = editable && canDo;
  return (
    <Tooltip>
      {/* A disabled button takes no pointer events: the wrapper carries the tooltip. */}
      <TooltipTrigger asChild>
        <span data-testid={`${direction}-trigger`} className="inline-flex">
          {/* `aria-disabled`, not `disabled`: a disabled button drops focus to the page (after the last
              undo, say) and cannot be reached by keyboard to read why. The click guard replaces `disabled`. */}
          <Button
            type="button"
            variant="ghost"
            size="icon"
            data-testid={`${direction}-button`}
            aria-label={tooltip}
            aria-disabled={!enabled}
            onClick={() => { if (enabled) dispatch(command); }}
            className="rounded-none hover:bg-white aria-disabled:pointer-events-none aria-disabled:opacity-50"
          >
            <Icon className="size-4" />
          </Button>
        </span>
      </TooltipTrigger>
      <TooltipContent side="top" sideOffset={8}>
        {tooltip}
        {enabled && <kbd className="ml-2 font-sans opacity-70">{historyShortcutLabel(direction)}</kbd>}
      </TooltipContent>
    </Tooltip>
  );
}

/**
 * The undo and redo buttons of the graph history, with the message bubble about
 * what the last undo or redo could not do. The buttons dispatch `edit.undo` and
 * `edit.redo`; they always act on the graph history, whatever has focus.
 *
 * The live region is always in the page (a region that appears together with its
 * text is not announced reliably); the bubble inside it is there only while there is a message.
 *
 * @param {Object} props
 * @param {import('../commands/types').GraphHistory} props.history
 * @param {{ text: string, id: number } | null} props.feedback
 * @param {(commandId: string) => unknown} props.dispatch
 */
export function UndoToolbar({ history, feedback, dispatch }) {
  return (
    <div className="relative" data-testid="undo-toolbar">
      <div
        role="group"
        aria-label="Undo and redo"
        data-testid="undo-group"
        className="flex h-full divide-x divide-gray-200 overflow-hidden rounded-md border border-gray-200 bg-white/95 shadow-lg backdrop-blur-sm"
      >
        <HistoryButton direction="undo" label={history.undoLabel} canDo={history.canUndo} editable={history.canUserMutate} dispatch={dispatch} />
        <HistoryButton direction="redo" label={history.redoLabel} canDo={history.canRedo} editable={history.canUserMutate} dispatch={dispatch} />
      </div>
      <div
        role="status"
        aria-live="polite"
        aria-atomic="true"
        data-testid="undo-feedback"
        className="pointer-events-none absolute bottom-full right-0 mb-2"
      >
        {feedback && (
          <p key={feedback.id} className="w-max max-w-xs rounded-lg border border-slate-300 bg-white/95 px-3 py-2 text-sm text-slate-800 shadow-lg backdrop-blur-sm">
            {feedback.text}
          </p>
        )}
      </div>
    </div>
  );
}
