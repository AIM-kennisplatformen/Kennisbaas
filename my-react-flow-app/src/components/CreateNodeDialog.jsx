import { useState, useEffect, useRef } from 'react';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from './ui/dialog';
import { Button } from './ui/button';
import { Input } from './ui/input';
import { Label } from './ui/label';
import { ENTITY_TYPES, getEntityColor } from '../utils/colorUtils';

export function CreateNodeDialog({
  open,
  onOpenChange,
  onConfirm,
  onCancel,
  sourceEntity,
}) {
  const [title, setTitle] = useState('');
  const [type, setType] = useState('nugget');
  const titleRef = useRef(null);

  useEffect(() => {
    if (open) {
      setTitle('');
      setType('nugget');
      setTimeout(() => titleRef.current?.focus(), 100);
    }
  }, [open]);

  const handleSubmit = (e) => {
    e?.preventDefault();
    if (!title.trim()) return;
    onConfirm({ title: title.trim(), type });
  };

  const handleKeyDown = (e) => {
    if (e.key === 'Enter' && title.trim()) {
      e.preventDefault();
      handleSubmit();
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-sm border-[#d8cfc3]/78 bg-[#f3efe8]/99 shadow-2xl dark:border-white/10 dark:bg-[#242320]/97">
        <DialogHeader>
          <DialogTitle className="text-base font-semibold text-foreground">
            {sourceEntity ? `Create node connected to ${sourceEntity.title}` : 'Create new node'}
          </DialogTitle>
          <DialogDescription className="sr-only">
            Enter a title and select a type for the new node.
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="node-title" className="text-xs text-muted-foreground">
              Title
            </Label>
            <Input
              ref={titleRef}
              id="node-title"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              onKeyDown={handleKeyDown}
              placeholder="Enter node name..."
              className="border-[#d8cfc3]/80 bg-[#faf7f2] focus-visible:border-[#b7aea3] focus-visible:ring-[#b7aea3]/30 dark:border-white/10 dark:bg-[#2b2926] dark:focus-visible:border-[#706a64] dark:focus-visible:ring-[#706a64]/30"
            />
          </div>

          <div className="space-y-1.5">
            <Label className="text-xs text-muted-foreground">Type</Label>
            <div className="flex flex-wrap gap-1.5">
              {ENTITY_TYPES.map((t) => {
                const color = getEntityColor(t);
                const isActive = t === type;
                return (
                  <button
                    key={t}
                    type="button"
                    onClick={() => setType(t)}
                    className={`
                      rounded-full px-2.5 py-1 text-xs font-medium transition-all duration-150 capitalize
                      ${isActive
                        ? 'text-white shadow-sm scale-105'
                        : 'border border-[#d8cfc3]/60 bg-[#e8e0d5] text-muted-foreground hover:border-[#c9beb0] hover:text-foreground dark:border-white/8 dark:bg-[#2d2a26] dark:hover:border-white/14'
                      }
                    `}
                    style={isActive ? { backgroundColor: color } : undefined}
                  >
                    {t}
                  </button>
                );
              })}
            </div>
          </div>

          <DialogFooter className="gap-2 sm:gap-2">
            <Button type="button" variant="ghost" onClick={onCancel} className="text-muted-foreground dark:hover:bg-white/6">
              Cancel
            </Button>
            <Button
              type="submit"
              disabled={!title.trim()}
              className="bg-[#3b3834] text-[#f7f3ed] hover:bg-[#312e2b] dark:bg-[#d8cfc3] dark:text-[#1f1d1a] dark:hover:bg-[#cfc5b8]"
            >
              Create
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
