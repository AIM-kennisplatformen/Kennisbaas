import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';

import { SESSION_EXPIRED_EVENT } from '../../hooks/useUserSession';
import { Button } from '../ui/button';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '../ui/dialog';

export function SessionExpiredDialog() {
  const [open, setOpen] = useState(false);
  const [destination, setDestination] = useState('/');
  const navigate = useNavigate();

  useEffect(() => {
    const show = (event) => {
      setDestination(event.detail?.destination || '/');
      setOpen(true);
    };
    window.addEventListener(SESSION_EXPIRED_EVENT, show);
    return () => window.removeEventListener(SESSION_EXPIRED_EVENT, show);
  }, []);

  const handleSignInAgain = () => {
    setOpen(false);
    navigate('/login', {
      replace: true,
      state: { from: destination },
    });
  };

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="kb-paper" data-testid="session-expired-dialog" showCloseButton={false}>
        <DialogHeader>
          <DialogTitle>Session expired</DialogTitle>
        </DialogHeader>
        <p className="text-sm text-stone-600">
          Sign in again to continue. Your current destination will be restored.
        </p>
        <DialogFooter>
          <Button
            onClick={handleSignInAgain}
          >
            Sign in again
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}