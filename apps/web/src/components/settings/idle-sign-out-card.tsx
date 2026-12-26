import { useState } from 'react';
import { TriangleAlert } from 'lucide-react';
import { IDLE_SIGN_OUT_CHOICES, type ClinicSettings } from '@vitalhis/shared';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { HelpTarget } from '@/components/help/help-target';
import { SETTINGS_HELP } from '@/components/settings/help';
import { ErrorState } from '@/components/states';

/** "15 minutes", "1 hour", "8 hours". */
const lengthText = (minutes: number) => {
  if (minutes < 60 || minutes % 60) return `${minutes} minutes`;
  return minutes === 60 ? '1 hour' : `${minutes / 60} hours`;
};

/** Settings → Sign-in security: minutes without activity before everyone is signed out. Turning it off asks first. */
export function IdleSignOutCard({ settings, disabled, onSave }: { settings: { data?: ClinicSettings; isError: boolean; error: Error | null; refetch: () => unknown }; disabled: boolean; onSave: (minutes: number) => void }) {
  const [confirming, setConfirming] = useState(false);
  const minutes = settings.data?.idleSignOutMinutes;
  const choices: number[] = [...IDLE_SIGN_OUT_CHOICES];
  // Saved some other way (the API takes any number of minutes): still shown as what it is.
  if (minutes && !choices.includes(minutes)) choices.push(minutes);
  return (
    <Card className="max-w-2xl">
      <CardHeader>
        <CardTitle>
          <HelpTarget help={SETTINGS_HELP.idleSignOut}>Sign out after inactivity</HelpTarget>
        </CardTitle>
        <CardDescription>Keeps client information off a screen nobody is watching. A shorter time is safer.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {settings.isError ? (
          <ErrorState message={settings.error?.message ?? 'The settings could not be loaded.'} onRetry={() => void settings.refetch()} />
        ) : minutes === undefined ? (
          <Skeleton className="h-12 w-full" />
        ) : (
          <>
            <div className="flex items-start justify-between gap-4 max-md:flex-col">
              <div className="min-w-0 space-y-0.5">
                <Label htmlFor="setting-idle-sign-out">Time without activity</Label>
                <p className="text-sm text-muted-foreground">Everyone gets a warning one minute before. Tabs already open follow a change within a few minutes.</p>
              </div>
              <Select value={String(minutes)} onValueChange={(v) => (v === '0' ? setConfirming(true) : onSave(Number(v)))} disabled={disabled}>
                <SelectTrigger id="setting-idle-sign-out" className="w-36 shrink-0 max-md:w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {choices.sort((a, b) => a - b).map((n) => (
                    <SelectItem key={n} value={String(n)}>
                      {lengthText(n)}
                    </SelectItem>
                  ))}
                  <SelectItem value="0">Off</SelectItem>
                </SelectContent>
              </Select>
            </div>
            {minutes === 0 && (
              <Alert className="border-warning/50">
                <TriangleAlert className="text-warning" />
                <AlertTitle>Nobody is signed out for inactivity</AlertTitle>
                <AlertDescription>Anyone who reaches a computer left open can see client information. Pick a time again before the clinic uses the app every day.</AlertDescription>
              </Alert>
            )}
          </>
        )}
      </CardContent>
      <Dialog open={confirming} onOpenChange={setConfirming}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Turn off sign-out after inactivity?</DialogTitle>
            <DialogDescription>
              This is for every account, not only yours. A computer left open keeps showing client information to anyone who walks up to it, for as long as the browser stays open. There is no daily limit either.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirming(false)}>
              Keep it on
            </Button>
            <Button
              variant="destructive"
              onClick={() => {
                setConfirming(false);
                onSave(0);
              }}
            >
              Turn off
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  );
}
