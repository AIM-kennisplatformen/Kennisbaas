import { useState, useEffect, useRef } from 'react';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from './ui/dialog';
import { Button } from './ui/button';
import { Input } from './ui/input';
import { Label } from './ui/label';
import { Textarea } from './ui/textarea';
import { getEntityColor } from '../utils/colorUtils';
import { ArrowRight } from 'lucide-react';

export function ConnectionDialog({ open, onOpenChange, sourceEntity, targetEntity, onConfirm, onCancel }) {
  const [labelForward, setLabelForward] = useState('');
  const [labelBackward, setLabelBackward] = useState('');
  const [description, setDescription] = useState('');
  const forwardRef = useRef(null);

  useEffect(() => {
    if (open) {
      setLabelForward('');
      setLabelBackward('');
      setDescription('');
      setTimeout(() => forwardRef.current?.focus(), 100);
    }
  }, [open]);

  const handleSubmit = (e) => {
    e?.preventDefault();
    if (!labelForward.trim()) return;
    onConfirm({
      labelForward: labelForward.trim(),
      labelBackward: labelBackward.trim(),
      description: description.trim(),
    });
  };

  const handleKeyDown = (e) => {
    if (e.key === 'Enter' && !e.shiftKey && labelForward.trim()) {
      e.preventDefault();
      handleSubmit();
    }
  };

  if (!sourceEntity || !targetEntity) return null;

  const sourceColor = getEntityColor(sourceEntity.type);
  const targetColor = getEntityColor(targetEntity.type);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md border-[#d8cfc3]/70 bg-[#f3efe8]/96 shadow-2xl dark:border-white/8 dark:bg-[#242320]/94">
        <DialogHeader>
          <DialogTitle className="text-base font-semibold text-foreground">
            Describe this relationship
          </DialogTitle>
          <DialogDescription className="sr-only">
            Define the forward and backward labels for this connection.
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="space-y-4">
          {/* Visual: Source → Target */}
          <div className="flex items-center gap-3 rounded-lg border border-[#d8cfc3]/60 bg-[#e8e0d5]/85 px-4 py-3 dark:border-white/8 dark:bg-[#2d2a26]">
            <span
              className="inline-flex items-center rounded-full px-2.5 py-1 text-xs font-medium text-white/90 shrink-0"
              style={{ backgroundColor: sourceColor }}
            >
              {sourceEntity.title}
            </span>
            <ArrowRight className="w-4 h-4 text-muted-foreground shrink-0" />
            <span
              className="inline-flex items-center rounded-full px-2.5 py-1 text-xs font-medium text-white/90 shrink-0"
              style={{ backgroundColor: targetColor }}
            >
              {targetEntity.title}
            </span>
          </div>

          {/* Forward label */}
          <div className="space-y-1.5">
            <Label htmlFor="label-forward" className="text-xs text-muted-foreground">
              How does <span className="font-semibold text-foreground">{sourceEntity.title}</span> relate to <span className="font-semibold text-foreground">{targetEntity.title}</span>?
            </Label>
            <Input
              ref={forwardRef}
              id="label-forward"
              value={labelForward}
              onChange={(e) => setLabelForward(e.target.value)}
              onKeyDown={handleKeyDown}
              placeholder='e.g. "plays in", "composed by", "influenced"'
              className="border-[#d8cfc3]/80 bg-[#faf7f2] focus-visible:border-[#b7aea3] focus-visible:ring-[#b7aea3]/30 dark:border-white/10 dark:bg-[#2b2926] dark:focus-visible:border-[#706a64] dark:focus-visible:ring-[#706a64]/30"
            />
          </div>

          {/* Backward label */}
          <div className="space-y-1.5">
            <Label htmlFor="label-backward" className="text-xs text-muted-foreground">
              Reverse: how does <span className="font-semibold text-foreground">{targetEntity.title}</span> relate back?
              <span className="text-muted-foreground/60 ml-1">(optional)</span>
            </Label>
            <Input
              id="label-backward"
              value={labelBackward}
              onChange={(e) => setLabelBackward(e.target.value)}
              onKeyDown={handleKeyDown}
              placeholder='e.g. "has member", "composed", "was influenced by"'
              className="border-[#d8cfc3]/80 bg-[#faf7f2] focus-visible:border-[#b7aea3] focus-visible:ring-[#b7aea3]/30 dark:border-white/10 dark:bg-[#2b2926] dark:focus-visible:border-[#706a64] dark:focus-visible:ring-[#706a64]/30"
            />
          </div>

          {/* Description */}
          <div className="space-y-1.5">
            <Label htmlFor="description" className="text-xs text-muted-foreground">
              Description <span className="text-muted-foreground/60">(optional)</span>
            </Label>
            <Textarea
              id="description"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Additional context about this relationship..."
              rows={2}
              className="resize-none border-[#d8cfc3]/80 bg-[#faf7f2] focus-visible:border-[#b7aea3] focus-visible:ring-[#b7aea3]/30 dark:border-white/10 dark:bg-[#2b2926] dark:focus-visible:border-[#706a64] dark:focus-visible:ring-[#706a64]/30"
            />
          </div>

          <DialogFooter className="gap-2 sm:gap-2">
            <Button type="button" variant="ghost" onClick={onCancel} className="text-muted-foreground dark:hover:bg-white/6">
              Cancel
            </Button>
            <Button
              type="submit"
              disabled={!labelForward.trim()}
              className="bg-[#3b3834] text-[#f7f3ed] hover:bg-[#312e2b] dark:bg-[#d8cfc3] dark:text-[#1f1d1a] dark:hover:bg-[#cfc5b8]"
            >
              Create Connection
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
