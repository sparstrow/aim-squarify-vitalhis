import { useState } from 'react';
import { MY_NOTIFICATION_GROUPS, type MyNotificationSettingKind, type MyNotificationSettingsResponse } from '@vitalhis/shared';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { Switch } from '@/components/ui/switch';
import { DeviceAlerts } from '@/components/chat/alerts-button';
import { HelpTarget } from '@/components/help/help-target';
import { MY_NOTIFICATIONS_HELP as HELP } from '@/components/my-notifications/help';
import { ErrorState, PageHeader } from '@/components/states';
import { TimeField } from '@/components/time-field';
import { useMyNotificationSettings, useSaveMyNotificationSettings } from '@/lib/my-notifications';
import { useCan } from '@/lib/session';

/** What the signed-in person hears about, and where (/notifications/settings). Everyone has their own. */
export function MyNotificationSettingsPage() {
  const settings = useMyNotificationSettings();
  return (
    <>
      <PageHeader title="My notification settings" help={HELP.page} description="Choose what VitalHIS tells you about, and where." />
      {settings.isError ? (
        <ErrorState message={settings.error.message} onRetry={() => void settings.refetch()} />
      ) : !settings.data ? (
        <div className="max-w-2xl space-y-4" aria-busy="true" aria-label="Loading your settings">
          <Skeleton className="h-28 w-full rounded-xl" />
          <Skeleton className="h-96 w-full rounded-xl" />
        </div>
      ) : (
        <div className="grid max-w-2xl gap-4">
          <Card className="gap-4">
            <CardHeader>
              <CardTitle>
                <HelpTarget help={HELP.device}>Alerts on this device</HelpTarget>
              </CardTitle>
              <CardDescription>Turn them on once on each phone or computer you want alerts on.</CardDescription>
            </CardHeader>
            <CardContent className="max-w-sm space-y-3">
              <DeviceAlerts />
            </CardContent>
          </Card>
          <What data={settings.data} />
          {settings.data.linked && <Quiet key={JSON.stringify(settings.data.quiet)} quiet={settings.data.quiet} />}
        </div>
      )}
    </>
  );
}

function What({ data }: { data: MyNotificationSettingsResponse }) {
  const save = useSaveMyNotificationSettings();
  const chat = useCan('chat.use');
  const groups = MY_NOTIFICATION_GROUPS.filter((g) => (g.settings[0]!.kind === 'chat' ? chat : data.linked));
  const set = (kind: MyNotificationSettingKind, level: 'off' | 'app' | 'phone') => save.mutate({ levels: { [kind]: level } });
  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <HelpTarget help={HELP.what}>What you hear about</HelpTarget>
        </CardTitle>
        <CardDescription>
          {data.linked
            ? 'Alerts on your phone never say who, when or where. Open VitalHIS to see.'
            : 'Your account isn’t linked to a staff member, so there are no sessions, time off or hours of your own to hear about. An owner or admin can link it.'}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-6">
        {groups.map((g) => (
          <section key={g.title} className="space-y-3">
            <div className="grid grid-cols-[1fr_4.5rem_4.5rem] items-end gap-2 border-b pb-2 text-xs font-medium text-muted-foreground">
              <h3 className="tracking-wide uppercase">{g.title}</h3>
              <span className="text-center" aria-hidden="true">
                In VitalHIS
              </span>
              <span className="text-center" aria-hidden="true">
                On my phone
              </span>
            </div>
            {g.settings.map((s) => {
              const level = data.levels[s.kind];
              return (
                <div key={s.kind} className="grid grid-cols-[1fr_4.5rem_4.5rem] items-center gap-2">
                  <div className="min-w-0 space-y-0.5">
                    <p className="text-sm font-medium">{s.label}</p>
                    <p className="text-sm text-muted-foreground">{s.description}</p>
                  </div>
                  <span className="text-center">
                    {s.kind === 'chat' ? (
                      <span className="text-xs text-muted-foreground">Always</span>
                    ) : (
                      <Switch aria-label={`${s.label}, in VitalHIS`} checked={level !== 'off'} disabled={save.isPending} onCheckedChange={(on) => set(s.kind, on ? 'app' : 'off')} />
                    )}
                  </span>
                  <span className="text-center">
                    <Switch aria-label={`${s.label}, on my phone`} checked={level === 'phone'} disabled={save.isPending || level === 'off'} onCheckedChange={(on) => set(s.kind, on ? 'phone' : 'app')} />
                  </span>
                </div>
              );
            })}
          </section>
        ))}
        {!groups.length && <p className="text-sm text-muted-foreground">Nothing to choose yet.</p>}
      </CardContent>
    </Card>
  );
}

function Quiet({ quiet }: { quiet: MyNotificationSettingsResponse['quiet'] }) {
  const save = useSaveMyNotificationSettings();
  const [from, setFrom] = useState(quiet.from);
  const [to, setTo] = useState(quiet.to);
  const changed = from !== quiet.from || to !== quiet.to;
  const problem = !from || !to ? 'Enter both times.' : from === to ? 'The start and end can’t be the same.' : null;
  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <HelpTarget help={HELP.quiet}>Quiet hours</HelpTarget>
        </CardTitle>
        <CardDescription>Phone alerts about your sessions, time off and hours wait until quiet hours end. Team chat alerts still come through.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="flex items-center justify-between gap-4">
          <Label htmlFor="quiet-on">Hold alerts during quiet hours</Label>
          <Switch id="quiet-on" checked={quiet.on} disabled={save.isPending} onCheckedChange={(on) => save.mutate({ quiet: { ...quiet, on } })} />
        </div>
        {quiet.on && (
          <form
            className="flex flex-wrap items-end gap-3"
            onSubmit={(e) => {
              e.preventDefault();
              if (changed && !problem) save.mutate({ quiet: { on: true, from, to } });
            }}
          >
            <div className="space-y-1.5">
              <Label htmlFor="quiet-from">From</Label>
              <TimeField id="quiet-from" value={from} onChange={setFrom} stepMinutes={5} className="w-36" />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="quiet-to">To</Label>
              <TimeField id="quiet-to" value={to} onChange={setTo} stepMinutes={5} className="w-36" />
            </div>
            {changed && (
              <Button type="submit" disabled={!!problem || save.isPending}>
                Save times
              </Button>
            )}
            {changed && problem && (
              <p role="alert" className="w-full text-sm text-destructive">
                {problem}
              </p>
            )}
          </form>
        )}
      </CardContent>
    </Card>
  );
}
