import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import type { ClinicSettings, ClinicSettingsUpdate } from "@vitalhis/shared";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { Input } from "@/components/ui/input";
import { HOURS_HELP } from "@/components/hours/help";
import { useState } from "react";
import { ErrorState, NoAccess, PageHeader } from "@/components/states";
import { HelpTarget } from "@/components/help/help-target";
import { SETTINGS_HELP } from "@/components/settings/help";
import { PROPOSAL_HELP } from "@/components/schedule-proposals/help";
import type { HelpEntry } from "@/components/help/types";
import { api } from "@/lib/api";
import { clinicSettingsKey, useClinicSettings } from "@/lib/clinic-settings";
import { useCan } from "@/lib/session";

/**
 * Settings: clinic-wide switches that turn features on or off. Owners and admins (users.manage)
 * change them; the server applies them to everyone at once.
 */
export function SettingsPage() {
  const allowed = useCan("users.manage");
  const queryClient = useQueryClient();
  const settings = useClinicSettings();
  const save = useMutation({
    mutationFn: (body: ClinicSettingsUpdate) =>
      api<ClinicSettings>("/settings", { method: "PUT", body }),
    onSuccess: (next) => {
      queryClient.setQueryData(clinicSettingsKey, next);
      // Checks and lists that depend on a switch are read again.
      void queryClient.invalidateQueries({
        predicate: (q) => q.queryKey[0] !== clinicSettingsKey[0],
      });
      toast.success("Settings saved");
    },
    onError: (e: Error) => toast.error(e.message),
  });

  if (!allowed) return <NoAccess />;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Settings"
        description="Turn clinic features on or off for everyone."
        help={SETTINGS_HELP.page}
      />
      <Card className="max-w-2xl">
        <CardHeader>
          <CardTitle>
            <HelpTarget help={SETTINGS_HELP.features}>Features</HelpTarget>
          </CardTitle>
          <CardDescription>
            Switched-off features are hidden and give no warnings. Nothing saved
            is deleted.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {settings.isError ? (
            <ErrorState
              message={settings.error.message}
              onRetry={() => void settings.refetch()}
            />
          ) : !settings.data ? (
            <Skeleton className="h-12 w-full" />
          ) : (
            <div className="flex items-start justify-between gap-4">
              <div className="space-y-0.5">
                <HelpTarget help={SETTINGS_HELP.whereTheyWork}>
                  <Label htmlFor="setting-where-they-work">
                    Where they work
                  </Label>
                </HelpTarget>
                <p className="text-sm text-muted-foreground">
                  Settings each therapist works in (Clinic, In-home, Online…),
                  and warnings when a session is in another one.
                </p>
              </div>
              <Switch
                id="setting-where-they-work"
                checked={settings.data.whereTheyWork}
                disabled={save.isPending}
                onCheckedChange={(whereTheyWork) =>
                  save.mutate({ whereTheyWork })
                }
              />
            </div>
          )}
          {settings.data && (
            <NumberSetting
              id="setting-notice-days"
              label="Notice days"
              help={HOURS_HELP.noticeDays}
              description="How far ahead time off and new hours should be asked for. Later requests show “Short notice”."
              min={0}
              max={90}
              value={settings.data.noticeDays}
              disabled={save.isPending}
              onSave={(noticeDays) => save.mutate({ noticeDays })}
            />
          )}
          {settings.data && (
            <NumberSetting
              id="setting-proposal-hold-days"
              label="Proposal hold days"
              help={PROPOSAL_HELP.holdDays}
              description="How long a proposed schedule holds its therapists’ times while the family decides."
              min={1}
              max={60}
              value={settings.data.proposalHoldDays}
              disabled={save.isPending}
              onSave={(proposalHoldDays) => save.mutate({ proposalHoldDays })}
            />
          )}
        </CardContent>
      </Card>
    </div>
  );
}

/** A whole-number clinic setting, saved when the field loses focus. */
function NumberSetting({
  id,
  label,
  help,
  description,
  min,
  max,
  value,
  disabled,
  onSave,
}: {
  id: string;
  label: string;
  help: HelpEntry;
  description: string;
  min: number;
  max: number;
  value: number;
  disabled: boolean;
  onSave: (n: number) => void;
}) {
  const [text, setText] = useState(String(value));
  const n = Number(text);
  const valid =
    text.trim() !== "" && Number.isInteger(n) && n >= min && n <= max;
  const commit = () => {
    if (valid && n !== value) onSave(n);
    else if (!valid) setText(String(value));
  };
  return (
    <div className="mt-5 flex items-start justify-between gap-4 border-t pt-5">
      <div className="space-y-0.5">
        <HelpTarget help={help}>
          <Label htmlFor={id}>{label}</Label>
        </HelpTarget>
        <p className="text-sm text-muted-foreground">{description}</p>
      </div>
      <Input
        id={id}
        type="number"
        min={min}
        max={max}
        className="w-20"
        value={text}
        disabled={disabled}
        aria-invalid={!valid}
        onChange={(e) => setText(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => e.key === "Enter" && commit()}
      />
    </div>
  );
}
