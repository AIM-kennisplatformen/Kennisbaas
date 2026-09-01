import { Button } from './ui/button';
import { Checkbox } from './ui/checkbox';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from './ui/dialog';
import { Label } from './ui/label';


export function DeleteConfirmationDialog({
  open,
  count,
  dontAskAgain,
  onDontAskAgainChange,
  onCancel,
  onConfirm,
}) {
  return (
    <Dialog open={open} onOpenChange={(nextOpen) => { if (!nextOpen) onCancel(); }}>
      <DialogContent showCloseButton={false} data-testid="delete-confirm-dialog" className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{count > 1 ? 'Delete concepts?' : 'Delete concept?'}</DialogTitle>
          <DialogDescription>
            {count > 1
              ? `Are you sure you want to delete ${count} concepts and their relations? This cannot be undone.`
              : 'Are you sure you want to delete this concept and its relations? This cannot be undone.'}
          </DialogDescription>
        </DialogHeader>
        <div className="flex items-center gap-2">
          <Checkbox
            id="delete-dont-ask"
            checked={dontAskAgain}
            onCheckedChange={(checked) => onDontAskAgainChange(checked === true)}
            data-testid="delete-dont-ask-checkbox"
          />
          <Label htmlFor="delete-dont-ask" className="text-sm font-normal text-muted-foreground">
            Don&apos;t ask again
          </Label>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onCancel} data-testid="delete-cancel-button">Cancel</Button>
          <Button variant="destructive" onClick={onConfirm} data-testid="delete-confirm-button">Delete</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
