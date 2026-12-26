import { useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { useChatAlerts } from '@/lib/chat-alerts';
import { useSession } from '@/lib/session';

/** The account ids already asked in this browser, so each person is asked once per device. */
const ASKED_KEY = 'vitalhis.alertsAsked';
const ASKED_MAX = 50;

function loadAsked(): string[] {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(ASKED_KEY) ?? '[]');
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

function rememberAsked(userId: string) {
  try {
    localStorage.setItem(ASKED_KEY, JSON.stringify([userId, ...loadAsked().filter((id) => id !== userId)].slice(0, ASKED_MAX)));
  } catch {
    // Storage unavailable: they may be asked again next time.
  }
}

/**
 * The first time someone uses VitalHIS on a device, ask whether to turn on alerts for new messages.
 * Browsers only allow alerts after a tap, so they can't be on from the start. Not shown where alerts
 * can't be turned on: no keys on the server, blocked, or an iPhone that isn't using the Home Screen app.
 */
export function AlertsPrompt() {
  const userId = useSession().data?.user.id;
  // A different person signing in starts afresh.
  return userId ? <Prompt key={userId} userId={userId} /> : null;
}

function Prompt({ userId }: { userId: string }) {
  const { state, turnOn, busy, error } = useChatAlerts();
  const [asked, setAsked] = useState(() => loadAsked().includes(userId));
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (asked) return;
    if (state === 'on') {
      // Turned on here, or with the bell in Team chat.
      rememberAsked(userId);
      setAsked(true);
      if (open) toast.success('Alerts are on for this device');
      setOpen(false);
    } else if (state === 'off' && !error) {
      setOpen(true);
    }
  }, [asked, state, error, open, userId]);

  const close = () => {
    rememberAsked(userId);
    setAsked(true);
    setOpen(false);
  };
  const blocked = state === 'blocked';

  return (
    <Dialog open={open} onOpenChange={(o) => !o && !busy && close()}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>{blocked ? 'Alerts are blocked' : 'Get alerts for new messages?'}</DialogTitle>
          <DialogDescription>
            {blocked
              ? 'Your phone or browser is set to block them. To get alerts later, allow notifications for VitalHIS in its settings, then use the bell in Team chat.'
              : 'Hear about new Team chat messages on this device, even when VitalHIS is closed. An alert never says who wrote or what. You can change this any time with the bell in Team chat.'}
          </DialogDescription>
        </DialogHeader>
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={close} disabled={busy}>
            {blocked ? 'Close' : 'Not now'}
          </Button>
          {!blocked && (
            <Button onClick={() => void turnOn()} disabled={busy}>
              {busy && <Loader2 className="animate-spin" aria-hidden="true" />}
              Turn on
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
