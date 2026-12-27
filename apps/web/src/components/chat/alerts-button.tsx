import { Link } from '@tanstack/react-router';
import { Bell, BellOff } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Skeleton } from '@/components/ui/skeleton';
import { useChatAlerts, type ChatAlertsState } from '@/lib/chat-alerts';
import { cn } from '@/lib/utils';

const BUTTON_LABELS: Record<ChatAlertsState, string> = {
  loading: 'Phone alerts',
  unavailable: 'Phone alerts (not set up)',
  unsupported: 'Phone alerts (not supported)',
  install: 'Phone alerts (install app first)',
  blocked: 'Phone alerts (blocked)',
  off: 'Phone alerts (off)',
  on: 'Phone alerts (on)',
};

/** Bell button in Team chat for turning phone and browser alerts on or off on this device. */
export function AlertsButton({ className }: { className?: string }) {
  const { state } = useChatAlerts();
  const label = BUTTON_LABELS[state];
  const isOn = state === 'on';

  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          className={cn('relative', isOn ? 'text-primary' : 'text-muted-foreground', className)}
          aria-label={label}
          title={label}
        >
          {isOn || state === 'loading' ? <Bell aria-hidden="true" /> : <BellOff aria-hidden="true" />}
          {isOn && <span className="absolute top-1.5 right-1.5 size-2 rounded-full bg-primary" aria-hidden="true" />}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-80 max-w-[calc(100vw-1rem)] space-y-3">
        <div className="space-y-1">
          <h2 className="text-sm font-semibold">Phone alerts</h2>
          <p className="text-xs leading-relaxed text-muted-foreground">
            You’ll hear about new messages, and changes to your own schedule, even when VitalHIS is closed. An alert never says who or what.
          </p>
        </div>

        <DeviceAlerts />
        <Link to="/notifications/settings" className="block text-xs font-medium text-primary hover:underline">
          Choose what you hear about
        </Link>
      </PopoverContent>
    </Popover>
  );
}

/** Turn alerts on or off on this device, or why that can't be done here. */
export function DeviceAlerts() {
  const { state, turnOn, turnOff, busy, error } = useChatAlerts();
  return (
    <>
      {state === 'loading' && (
        <div className="space-y-2" aria-busy="true" aria-label="Checking alert settings">
          <Skeleton className="h-8 w-full" />
        </div>
      )}

      {state === 'unavailable' && (
        <p className="text-xs leading-relaxed text-muted-foreground">
          Phone alerts aren’t set up yet. Ask an admin to turn them on for the clinic.
        </p>
      )}

      {state === 'unsupported' && (
        <p className="text-xs leading-relaxed text-muted-foreground">
          This browser doesn’t support phone alerts. Try Chrome, Edge, Firefox, or Safari.
        </p>
      )}

      {state === 'install' && (
        <div className="space-y-1.5 text-xs leading-relaxed text-muted-foreground">
          <p className="font-medium text-foreground">Install VitalHIS on this device first:</p>
          <ol className="list-decimal space-y-1 pl-4">
            <li>Tap Share in Safari.</li>
            <li>Tap Add to Home Screen.</li>
            <li>Open VitalHIS from your Home Screen and turn alerts on here.</li>
          </ol>
        </div>
      )}

      {state === 'blocked' && (
        <p className="text-xs leading-relaxed text-muted-foreground">
          Alerts are blocked for VitalHIS in this browser. Open your browser’s site settings for this page, set Notifications to Allow, and reload.
        </p>
      )}

      {state === 'off' && (
        <Button size="sm" className="w-full" disabled={busy} onClick={() => void turnOn()}>
          {busy ? 'Turning on…' : 'Turn on on this device'}
        </Button>
      )}

      {state === 'on' && (
        <div className="space-y-2">
          <p className="text-xs text-muted-foreground">Alerts are on for this device. Pressing Sign out turns them off.</p>
          <Button variant="outline" size="sm" className="w-full" disabled={busy} onClick={() => void turnOff()}>
            {busy ? 'Turning off…' : 'Turn off on this device'}
          </Button>
        </div>
      )}

      {error && (
        <p role="alert" className="text-xs leading-relaxed text-destructive">
          {error}
        </p>
      )}
    </>
  );
}
