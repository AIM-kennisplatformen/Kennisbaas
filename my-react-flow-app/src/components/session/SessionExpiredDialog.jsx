import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';

import { SESSION_EVENT, SESSION_EXPIRED_EVENT } from '../../hooks/useUserSession';
import { getStoredUserSession } from '../../utils/authSession';
import { Button } from '../ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '../ui/dialog';

export function SessionExpiredDialog() {
  const [open, setOpen] = useState(false);
  const destinationRef = useRef(null);
  const navigate = useNavigate();

  useEffect(() => {
    const show = (event) => {
      const destination = event.detail?.destination || '/';
      // Late failures belong to the same recovery, even after its dialog closes.
      if (destinationRef.current !== null || /^\/login(?:[/?#]|$)/.test(destination)) return;
      destinationRef.current = destination;
      setOpen(true);
    };
    const resetRecovery = () => {
      if (!getStoredUserSession()?.token) return;
      destinationRef.current = null;
      setOpen(false);
    };
    window.addEventListener(SESSION_EXPIRED_EVENT, show);
    window.addEventListener(SESSION_EVENT, resetRecovery);
    window.addEventListener('storage', resetRecovery);
    return () => {
      window.removeEventListener(SESSION_EXPIRED_EVENT, show);
      window.removeEventListener(SESSION_EVENT, resetRecovery);
      window.removeEventListener('storage', resetRecovery);
    };
  }, []);

  const handleSignInAgain = () => {
    setOpen(false);
    navigate('/login', {
      replace: true,
      state: { from: destinationRef.current || '/' },
    });
  };

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="kb-paper" data-testid="session-expired-dialog" showCloseButton={false}>
        <DialogHeader>
          <DialogTitle>Session expired</DialogTitle>
        </DialogHeader>
        <DialogDescription className="text-sm text-stone-600">
          Sign in again to continue. Your current destination will be restored.
        </DialogDescription>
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