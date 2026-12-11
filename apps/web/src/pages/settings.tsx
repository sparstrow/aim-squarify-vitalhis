import { useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import type { ClinicSettings, ClinicSettingsUpdate } from '@vitalhis/shared';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { Switch } from '@/components/ui/switch';
import { ErrorState, NoAccess, PageHeader } from '@/components/states';
import { HelpTarget } from '@/components/help/help-target';
import { SETTINGS_HELP } from '@/components/settings/help';
import { api } from '@/lib/api';
import { clinicSettingsKey, useClinicSettings } from '@/lib/clinic-settings';
import { useCan } from '@/lib/session';

/**
 * Settings: clinic-wide switches that turn features on or off. Owners and admins (users.manage)
 * change them; the server applies them to everyone at once.
 */
export function SettingsPage() {
  const allowed = useCan('users.manage');
  const queryClient = useQueryClient();
  const settings = useClinicSettings();
  const save = useMutation({
    mutationFn: (body: ClinicSettingsUpdate) => api<ClinicSettings>('/settings', { method: 'PUT', body }),
    onSuccess: (next) => {
      queryClient.setQueryData(clinicSettingsKey, next);
      // Checks and lists that depend on a switch are read again.
      void queryClient.invalidateQueries({ predicate: (q) => q.queryKey[0] !== clinicSettingsKey[0] });
      toast.success(next.whereTheyWork ? 'Where they work is on' : 'Where they work is off');
    },
    onError: (e: Error) => toast.error(e.message),
  });

  if (!allowed) return <NoAccess />;

  return (
    <div className="space-y-6">
      <PageHeader title="Settings" description="Turn clinic features on or off for everyone." help={SETTINGS_HELP.page} />
      <Card className="max-w-2xl">
        <CardHeader>
          <CardTitle>
            <HelpTarget help={SETTINGS_HELP.features}>Features</HelpTarget>
          </CardTitle>
          <CardDescription>Switched-off features are hidden and give no warnings. Nothing saved is deleted.</CardDescription>
        </CardHeader>
        <CardContent>
          {settings.isError ? (
            <ErrorState message={settings.error.message} onRetry={() => void settings.refetch()} />
          ) : !settings.data ? (
            <Skeleton className="h-12 w-full" />
          ) : (
            <div className="flex items-start justify-between gap-4">
              <div className="space-y-0.5">
                <HelpTarget help={SETTINGS_HELP.whereTheyWork}>
                  <Label htmlFor="setting-where-they-work">Where they work</Label>
                </HelpTarget>
                <p className="text-sm text-muted-foreground">
                  Settings each therapist works in (Clinic, In-home, Online…), and warnings when a session is in another one.
                </p>
              </div>
              <Switch
                id="setting-where-they-work"
                checked={settings.data.whereTheyWork}
                disabled={save.isPending}
                onCheckedChange={(whereTheyWork) => save.mutate({ whereTheyWork })}
              />
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
