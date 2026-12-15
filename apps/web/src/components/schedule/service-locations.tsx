import { useId } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { MapPin } from 'lucide-react';
import { toast } from 'sonner';
import { isAssistantService, type AgreedSchedule, type ClientServiceLocationsInput } from '@vitalhis/shared';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { HelpTarget } from '@/components/help/help-target';
import { SCHEDULE_HELP } from '@/components/schedule/help';
import { api } from '@/lib/api';

const NONE = 'none';

/**
 * "Different locations per service" on a client's agreed schedule: off for most clients; on, each
 * service they take can have its own location. Needs `schedule.plan`.
 */
export function ServiceLocationsSection({ clientId, schedule, onSaved }: { clientId: string; schedule: AgreedSchedule; onSaved: (next: AgreedSchedule) => void }) {
  const ids = useId();
  const queryClient = useQueryClient();
  const { enabled, options, services: set } = schedule.serviceLocations;
  // The assistant goes where the session is, so its service has no location of its own.
  const services = schedule.services.filter((s) => !isAssistantService(s.name));

  const save = useMutation({
    mutationFn: (body: ClientServiceLocationsInput) => api<AgreedSchedule>(`/clients/${clientId}/service-locations`, { method: 'PUT', body }),
    onSuccess: (next) => {
      onSaved(next);
      void queryClient.invalidateQueries({ queryKey: ['appointment-services'] });
      toast.success('Locations saved');
    },
    onError: (err) => toast.error(err.message),
  });

  return (
    <section className="space-y-3" aria-labelledby={`${ids}-title`}>
      <div className="flex items-center justify-between gap-3">
        <h3 id={`${ids}-title`} className="flex items-center gap-2 text-sm font-medium">
          <MapPin className="size-4 text-primary" aria-hidden="true" />
          <HelpTarget help={SCHEDULE_HELP.serviceLocations}>
            <Label htmlFor={`${ids}-on`}>Different locations per service</Label>
          </HelpTarget>
        </h3>
        <Switch id={`${ids}-on`} checked={enabled} disabled={save.isPending} onCheckedChange={(on) => save.mutate({ enabled: on, locations: [] })} />
      </div>

      {!enabled ? (
        <p className="text-sm text-muted-foreground">Off: the location follows the therapist’s hours when booking.</p>
      ) : !services.length ? (
        <p className="text-sm text-muted-foreground">This client has no services taken yet. Add them in the client’s details first.</p>
      ) : !options.length ? (
        <p className="text-sm text-muted-foreground">No locations yet. Add them on the Locations page.</p>
      ) : (
        <ul className="divide-y rounded-md border">
          {services.map((s) => (
            <li key={s.id} className="flex items-center justify-between gap-3 px-3 py-2">
              <Label htmlFor={`${ids}-${s.id}`} className="min-w-0 flex-1 truncate font-normal">
                {s.name}
              </Label>
              <Select
                value={set.find((x) => x.serviceId === s.id)?.locationId ?? NONE}
                disabled={save.isPending}
                onValueChange={(v) => save.mutate({ enabled: true, locations: [{ serviceId: s.id, locationId: v === NONE ? null : v }] })}
              >
                <SelectTrigger id={`${ids}-${s.id}`} className="w-44 shrink-0">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={NONE}>Not set</SelectItem>
                  {options.map((o) => (
                    <SelectItem key={o.id} value={o.id}>
                      {o.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
