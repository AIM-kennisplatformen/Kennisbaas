import { useAtomValue, useSetAtom } from 'jotai';
import { knowledgebaseTransitionAtom } from '../store/knowledgebaseTransitionAtom';
import { Button } from './ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from './ui/dialog';

export function KnowledgebaseTransitionModal() {
  const transition = useAtomValue(knowledgebaseTransitionAtom);
  const setTransition = useSetAtom(knowledgebaseTransitionAtom);
  return (
    <Dialog open={Boolean(transition)}>
      <DialogContent
        data-testid="knowledgebase-transition-modal"
        showCloseButton={false}
        onEscapeKeyDown={(event) => event.preventDefault()}
        onPointerDownOutside={(event) => event.preventDefault()}
        onInteractOutside={(event) => event.preventDefault()}
      >
        <DialogHeader>
          <DialogTitle>{transition?.phase === 'error' ? 'Could not switch knowledgebase' : 'Please wait a moment'}</DialogTitle>
          <DialogDescription>
            {transition?.phase === 'error'
              ? transition.error
              : 'We’re opening your knowledgebase and team view. Please wait a bit before continuing.'}
          </DialogDescription>
        </DialogHeader>
        {transition?.phase === 'error' && (
          <Button onClick={() => setTransition(null)}>Return to your current view</Button>
        )}
      </DialogContent>
    </Dialog>
  );
}
