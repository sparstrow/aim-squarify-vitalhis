import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import {
  ASSISTANT_COVERAGE,
  ASSISTANT_COVERAGE_LABELS,
  NOTIFICATION_SETTINGS,
  type AssistantCoverage,
  type ClinicSettings,
  type ClinicSettingsUpdate,
  type NotificationSettingKind,
  type NotificationSettings,
  type NotificationSettingsUpdate,
  TRAVEL_GAP_MAX,
  WARNINGS_MAX_WEEKS,
  REGULAR_WEEKS_OF,
} from '@vitalhis/shared';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { Switch } from '@/components/ui/switch';
import { Input } from '@/components/ui/input';
import { HOURS_HELP } from '@/components/hours/help';
import { useState } from 'react';
import { ErrorState, NoAccess, PageHeader } from '@/components/states';
import { HelpTarget } from '@/components/help/help-target';
import { AI_CHAT_HELP } from '@/components/ai-chat/help';
import { SETTINGS_HELP } from '@/components/settings/help';
import { GenderRuleSetting } from '@/components/gender/rule-setting';
import { CancellationsCards } from '@/components/settings/cancellations-cards';
import { InvoicingCards } from '@/components/settings/invoicing-cards';
import { SupervisionCard } from '@/components/settings/supervision-card';
import { GroupAccountsCard } from '@/components/settings/group-accounts-card';
import { HolidaysCard } from '@/components/settings/holidays-card';
import { IdleSignOutCard } from '@/components/settings/idle-sign-out-card';
import { NameRulesCard } from '@/components/settings/name-rules-card';
import { PROPOSAL_HELP } from '@/components/schedule-proposals/help';
import type { HelpEntry } from '@/components/help/types';
import { api } from '@/lib/api';
import { useAiChatStatus } from '@/lib/ai-chat';
import { clinicSettingsKey, useClinicSettings } from '@/lib/clinic-settings';
import { useCanAll } from '@/lib/session';

/** Saves clinic settings; the server applies them to everyone at once. */
function useSaveSettings() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: ClinicSettingsUpdate) => api<ClinicSettings>('/settings', { method: 'PUT', body }),
    onSuccess: (next) => {
      queryClient.setQueryData(clinicSettingsKey, next);
      // Checks and lists that depend on a setting are read again.
      void queryClient.invalidateQueries({
        predicate: (q) => q.queryKey[0] !== clinicSettingsKey[0],
      });
      toast.success('Settings saved');
    },
    onError: (e: Error) => toast.error(e.message),
  });
}

const WARNING_CHECKS = [
  { key: 'checkHours', label: 'Therapist’s hours', description: 'A session outside the therapist’s weekly hours.' },
  { key: 'checkWorkLocation', label: 'Where the therapist is', description: 'A session at another location than the therapist’s hours at that time.' },
  { key: 'checkPendingTimeOff', label: 'Time off waiting for approval', description: 'A session during time off that isn’t approved yet. Approved time off is always checked.' },
  { key: 'checkClientAvailability', label: 'When the client can come', description: 'A session outside the times the client can come.' },
] as const;

/** Settings → Configuration → Scheduling rules: the scheduling switches and numbers. */
export function SchedulingSettingsPage() {
  const allowed = useCanAll(['users.manage', 'settings.access']);
  const settings = useClinicSettings();
  const save = useSaveSettings();
  if (!allowed) return <NoAccess />;
  return (
    <div className="space-y-6">
      <PageHeader title="Scheduling rules" description="Clinic-wide rules for booking, recurring sessions and drafts, for everyone." help={SETTINGS_HELP.page} />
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
              <div className="min-w-0 space-y-0.5">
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
          {settings.data && (
            <div className="mt-5 flex items-start justify-between gap-4 border-t pt-5">
              <div className="min-w-0 space-y-0.5">
                <HelpTarget help={SETTINGS_HELP.siblingsTogether}>
                  <Label htmlFor="setting-siblings-together">Keep siblings together</Label>
                </HelpTarget>
                <p className="text-sm text-muted-foreground">
                  Linked brothers and sisters are picked up at the same time, with any services before it. Sessions that aren’t are flagged.
                </p>
              </div>
              <Switch
                id="setting-siblings-together"
                checked={settings.data.siblingsTogether}
                disabled={save.isPending}
                onCheckedChange={(siblingsTogether) => save.mutate({ siblingsTogether })}
              />
            </div>
          )}
          {settings.data && <GenderRuleSetting on={settings.data.genderRule} />}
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
          {settings.data && (
            <NumberSetting
              id="setting-travel-gap"
              label="Travel time between locations (minutes)"
              help={SETTINGS_HELP.travelGapMinutes}
              description="Time a therapist needs to get from one location to another. Sessions closer than this at different locations are flagged. 0 turns it off."
              min={0}
              max={TRAVEL_GAP_MAX}
              value={settings.data.travelGapMinutes}
              disabled={save.isPending}
              onSave={(travelGapMinutes) => save.mutate({ travelGapMinutes })}
            />
          )}
          {settings.data && (
            <>
              <NumberSetting
                id="setting-auto-session-weeks"
                label="Weeks of sessions ahead"
                help={SETTINGS_HELP.autoSessionWeeks}
                description="How many weeks ahead the Make sessions ahead job creates sessions from recurring sessions."
                min={1}
                max={12}
                value={settings.data.autoSessionWeeks}
                disabled={save.isPending}
                onSave={(autoSessionWeeks) => save.mutate({ autoSessionWeeks })}
              />
              <SwitchSetting
                id="setting-mark-time-off"
                label="Mark sessions during time off"
                help={SETTINGS_HELP.markTimeOffSessions}
                description="Sessions made while their therapist is on approved time off get the “Therapist time off” status, so you can decide who covers them."
                on={settings.data.markTimeOffSessions}
                disabled={save.isPending}
                onChange={(markTimeOffSessions) => save.mutate({ markTimeOffSessions })}
              />
              <SwitchSetting
                id="setting-mark-client-away"
                label="Keep sessions while a client is away"
                help={SETTINGS_HELP.markClientAwaySessions}
                description="Recurring sessions during a client’s time off go on the schedule as cancelled by the client. Off: they’re left out."
                on={settings.data.markClientAwaySessions}
                disabled={save.isPending}
                onChange={(markClientAwaySessions) => save.mutate({ markClientAwaySessions })}
              />
            </>
          )}
        </CardContent>
      </Card>
      <Card className="max-w-2xl">
        <CardHeader>
          <CardTitle>
            <HelpTarget help={SETTINGS_HELP.appointmentWarnings}>Appointment warnings</HelpTarget>
          </CardTitle>
          <CardDescription>Which of these checks give a warning. None of them stops a save.</CardDescription>
        </CardHeader>
        <CardContent>
          {settings.isError ? (
            <ErrorState message={settings.error.message} onRetry={() => void settings.refetch()} />
          ) : !settings.data ? (
            <Skeleton className="h-40 w-full" />
          ) : (
            <>
              {WARNING_CHECKS.map((c) => (
                <SwitchSetting key={c.key} id={`setting-${c.key}`} label={c.label} help={SETTINGS_HELP[c.key]} description={c.description} on={settings.data[c.key]} disabled={save.isPending} onChange={(on) => save.mutate({ [c.key]: on })} />
              ))}
              <NumberSetting
                id="setting-warning-weeks"
                label="Upcoming warnings: weeks ahead"
                help={SETTINGS_HELP.warningWeeks}
                description="How many weeks of appointments the warnings on client and staff profiles look through."
                min={1}
                max={WARNINGS_MAX_WEEKS}
                value={settings.data.warningWeeks}
                disabled={save.isPending}
                onSave={(warningWeeks) => save.mutate({ warningWeeks })}
              />
            </>
          )}
        </CardContent>
      </Card>
      <GroupAccountsCard />
      {settings.data && <SupervisionCard value={settings.data.supervisionHours} saving={save.isPending} onSave={(supervisionHours) => save.mutate({ supervisionHours })} />}
      <Card className="max-w-2xl">
        <CardHeader>
          <CardTitle>
            <HelpTarget help={SETTINGS_HELP.timeWindows}>Limits and reminders</HelpTarget>
          </CardTitle>
          <CardDescription>How far ahead the app looks, how early it reminds you, and how exact booked time has to be.</CardDescription>
        </CardHeader>
        <CardContent>
          {settings.isError ? (
            <ErrorState message={settings.error.message} onRetry={() => void settings.refetch()} />
          ) : !settings.data ? (
            <Skeleton className="h-40 w-full" />
          ) : (
            <>
              <NumberSetting
                id="setting-goal-tolerance"
                label="Goal tolerance (minutes)"
                help={SETTINGS_HELP.goalToleranceMinutes}
                description="How far booked time may be from a client’s weekly goal, or a session from its agreed length, and still count as met."
                min={0}
                max={60}
                value={settings.data.goalToleranceMinutes}
                disabled={save.isPending}
                onSave={(goalToleranceMinutes) => save.mutate({ goalToleranceMinutes })}
              />
              <NumberSetting
                id="setting-proposal-check-weeks"
                label="Proposal check weeks"
                help={SETTINGS_HELP.proposalCheckWeeks}
                description="How many weeks a proposed schedule is checked over for time off, last days and bookings."
                min={1}
                max={12}
                value={settings.data.proposalCheckWeeks}
                disabled={save.isPending}
                onSave={(proposalCheckWeeks) => save.mutate({ proposalCheckWeeks })}
              />
              <NumberSetting
                id="setting-resume-reminder"
                label="Paused service reminder (days before)"
                help={SETTINGS_HELP.resumeReminderDays}
                description="How long before a paused service is due back you’re reminded to confirm with the family."
                min={1}
                max={60}
                value={settings.data.resumeReminderDays}
                disabled={save.isPending}
                onSave={(resumeReminderDays) => save.mutate({ resumeReminderDays })}
              />
              <div className="mt-5 flex items-start justify-between gap-4 border-t pt-5 max-md:flex-col">
                <div className="min-w-0 space-y-0.5">
                  <HelpTarget help={SETTINGS_HELP.regularWeeks}>
                    <Label htmlFor="setting-regular-weeks">Regular without a recurring session</Label>
                  </HelpTarget>
                  <p className="text-sm text-muted-foreground">
                    Also counts a client as a therapist’s regular client when they had a session in enough of the last {REGULAR_WEEKS_OF} weeks. Leave it off while many therapists are away.
                  </p>
                </div>
                <Select value={String(settings.data.regularWeeks)} onValueChange={(v) => save.mutate({ regularWeeks: Number(v) })} disabled={save.isPending}>
                  <SelectTrigger id="setting-regular-weeks" className="w-36 shrink-0 max-md:w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="0">Off</SelectItem>
                    {[1, 2, 3, 4].map((n) => (
                      <SelectItem key={n} value={String(n)}>
                        {n} of {REGULAR_WEEKS_OF} weeks
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <NumberSetting
                id="setting-leaving-soon"
                label="Leaving soon (days)"
                help={SETTINGS_HELP.leavingSoonDays}
                description="How soon before their last day a therapist is listed as Leaving soon on the Staff page."
                min={1}
                max={180}
                value={settings.data.leavingSoonDays}
                disabled={save.isPending}
                onSave={(leavingSoonDays) => save.mutate({ leavingSoonDays })}
              />
              <NumberSetting
                id="setting-hours-end-soon"
                label="Hours end soon (days)"
                help={SETTINGS_HELP.hoursEndSoonDays}
                description="How soon before a therapist’s weekly hours run out the “Hours end” badge shows."
                min={1}
                max={180}
                value={settings.data.hoursEndSoonDays}
                disabled={save.isPending}
                onSave={(hoursEndSoonDays) => save.mutate({ hoursEndSoonDays })}
              />
            </>
          )}
        </CardContent>
      </Card>
      <Card className="max-w-2xl">
        <CardHeader>
          <CardTitle>
            <HelpTarget help={SETTINGS_HELP.therapistAssistant}>Therapist assistant</HelpTarget>
          </CardTitle>
          <CardDescription>How therapist assistants cover sessions for clients who need one.</CardDescription>
        </CardHeader>
        <CardContent>
          {settings.isError ? (
            <ErrorState message={settings.error.message} onRetry={() => void settings.refetch()} />
          ) : !settings.data ? (
            <Skeleton className="h-12 w-full" />
          ) : (
            <div className="flex items-start justify-between gap-4 max-md:flex-col">
              <div className="min-w-0 space-y-0.5">
                <HelpTarget help={SETTINGS_HELP.assistantCoverage} current={settings.data.assistantCoverage}>
                  <Label htmlFor="setting-assistant-coverage">Therapist assistant attends</Label>
                </HelpTarget>
                <p className="text-sm text-muted-foreground">How much of the session the therapist assistant covers.</p>
              </div>
              <Select
                value={settings.data.assistantCoverage}
                disabled={save.isPending}
                onValueChange={(v) => save.mutate({ assistantCoverage: v as AssistantCoverage })}
              >
                <SelectTrigger id="setting-assistant-coverage" className="w-40 shrink-0 max-md:w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {ASSISTANT_COVERAGE.map((c) => (
                    <SelectItem key={c} value={c}>
                      {ASSISTANT_COVERAGE_LABELS[c]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

/** Settings → Configuration → Ask VitalHIS. */
export function AskSettingsPage() {
  const allowed = useCanAll(['users.manage', 'settings.access']);
  const settings = useClinicSettings();
  const save = useSaveSettings();
  const ai = useAiChatStatus().data;
  if (!allowed) return <NoAccess />;
  return (
    <div className="space-y-6">
      <PageHeader title="Ask VitalHIS" description="Whether staff can ask the AI chat questions." help={AI_CHAT_HELP.setting} />
      <Card className="max-w-2xl">
        <CardHeader>
          <CardTitle>
            <HelpTarget help={AI_CHAT_HELP.setting}>Ask VitalHIS</HelpTarget>
          </CardTitle>
          <CardDescription>An AI chat that answers questions from what each person can already see. It can’t change anything.</CardDescription>
        </CardHeader>
        <CardContent>
          {settings.isError ? (
            <ErrorState message={settings.error.message} onRetry={() => void settings.refetch()} />
          ) : !settings.data ? (
            <Skeleton className="h-12 w-full" />
          ) : (
            <div className="flex items-start justify-between gap-4">
              <div className="min-w-0 space-y-1 text-sm text-muted-foreground">
                <Label htmlFor="setting-ai-chat" className="text-foreground">
                  Let staff ask questions
                </Label>
                <p>
                  Questions, and the client names and sessions needed to answer them, are sent to {ai?.provider ?? 'the AI provider'}. Turn this on only once the clinic has a
                  signed health-privacy agreement with them.
                </p>
                {ai && !ai.configured && <p>Not set up yet: the AI provider, model and key are set on the server first.</p>}
              </div>
              <Switch
                id="setting-ai-chat"
                checked={settings.data.aiChat}
                disabled={save.isPending || (!settings.data.aiChat && !ai?.configured)}
                onCheckedChange={(aiChat) => save.mutate({ aiChat })}
              />
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

/** Settings → Configuration → Scheduling → Holidays. */
export function HolidaysSettingsPage() {
  const allowed = useCanAll(['locations.edit', 'settings.access']);
  if (!allowed) return <NoAccess />;
  return (
    <div className="space-y-6">
      <PageHeader
        title="Holidays"
        description="Days, or part of a day, the clinic or a location is closed. Nothing is scheduled then."
        help={SETTINGS_HELP.holidays}
      />
      <HolidaysCard />
    </div>
  );
}

/** Settings → Configuration → Scheduling → Cancellations. */
export function CancellationsSettingsPage() {
  const allowed = useCanAll(['users.manage', 'settings.access']);
  const settings = useClinicSettings();
  const save = useSaveSettings();
  if (!allowed) return <NoAccess />;
  return (
    <div className="space-y-6">
      <PageHeader
        title="Cancellations"
        description="Whether changing a session’s status in VitalHIS updates billing and its cancellation fee service."
        help={SETTINGS_HELP.cancellations}
      />
      <CancellationsCards settings={settings} disabled={save.isPending} onSave={(statusBilling) => save.mutate({ statusBilling })} />
    </div>
  );
}

/** Settings → Configuration → Billing → Invoices. */
export function InvoicesSettingsPage() {
  const allowed = useCanAll(['users.manage', 'settings.access']);
  const settings = useClinicSettings();
  const save = useSaveSettings();
  if (!allowed) return <NoAccess />;
  return (
    <div className="space-y-6">
      <PageHeader title="Invoices" tabTitle="Invoice settings" description="What client invoices say, and which sessions stay off them." help={SETTINGS_HELP.invoicing} />
      <InvoicingCards settings={settings} disabled={save.isPending} onSave={(invoicing) => save.mutate({ invoicing })} />
    </div>
  );
}

/** Settings → Organization → Sign-in security. */
export function SignInSettingsPage() {
  const allowed = useCanAll(['users.manage', 'settings.access']);
  const settings = useClinicSettings();
  const save = useSaveSettings();
  if (!allowed) return <NoAccess />;
  return (
    <div className="space-y-6">
      <PageHeader title="Sign-in security" description="When the app signs people out on its own, for everyone in the clinic." help={SETTINGS_HELP.signIn} />
      <IdleSignOutCard settings={settings} disabled={save.isPending} onSave={(idleSignOutMinutes) => save.mutate({ idleSignOutMinutes })} />
    </div>
  );
}

/** Settings → Configuration → Clockify names. */
export function NameRulesSettingsPage() {
  const allowed = useCanAll(['users.manage', 'settings.access']);
  const settings = useClinicSettings();
  const save = useSaveSettings();
  if (!allowed) return <NoAccess />;
  return (
    <div className="space-y-6">
      <PageHeader title="Clockify names" description="How the app reads Clockify service and tag names." help={SETTINGS_HELP.nameRules} />
      <NameRulesCard settings={settings} disabled={save.isPending} onSave={(nameRules) => save.mutate({ nameRules })} />
    </div>
  );
}

/** Settings → Configuration → Notifications. */
export function NotificationSettingsPage() {
  const allowed = useCanAll(['users.manage', 'settings.access']);
  if (!allowed) return <NoAccess />;
  return (
    <div className="space-y-6">
      <PageHeader title="Notifications" description="What owners and admins are told about." help={SETTINGS_HELP.notifications} />
      <NotificationSettingsCard />
    </div>
  );
}

const SETTING_HELP: Record<NotificationSettingKind, HelpEntry> = { staff_left: SETTINGS_HELP.staffLeft, client_left: SETTINGS_HELP.clientLeft };
const notificationSettingsKey = ['notification-settings'] as const;

/** Which notifications owners and admins get, one group per module. */
function NotificationSettingsCard() {
  const queryClient = useQueryClient();
  const settings = useQuery({ queryKey: notificationSettingsKey, queryFn: () => api<NotificationSettings>('/notification-settings') });
  const save = useMutation({
    mutationFn: (body: NotificationSettingsUpdate) => api<NotificationSettings>('/notification-settings', { method: 'PUT', body }),
    onSuccess: (next) => {
      queryClient.setQueryData(notificationSettingsKey, next);
      toast.success('Notification settings saved');
    },
    onError: (e: Error) => toast.error(e.message),
  });
  return (
    <Card className="max-w-2xl">
      <CardHeader>
        <CardTitle>
          <HelpTarget help={SETTINGS_HELP.notifications}>Notifications</HelpTarget>
        </CardTitle>
        <CardDescription>What owners and admins are told about, in the bell and on the Notifications page.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-5">
        {settings.isError ? (
          <ErrorState message={settings.error.message} onRetry={() => void settings.refetch()} />
        ) : !settings.data ? (
          <Skeleton className="h-16 w-full" />
        ) : (
          NOTIFICATION_SETTINGS.map((group) => (
            <section key={group.module} className="space-y-3">
              <h3 className="text-xs font-medium tracking-wide text-muted-foreground uppercase">{group.module}</h3>
              {group.settings.map((s) => (
                <div key={s.kind} className="flex items-start justify-between gap-4">
                  <div className="min-w-0 space-y-0.5">
                    <HelpTarget help={SETTING_HELP[s.kind]}>
                      <Label htmlFor={`notify-${s.kind}`}>{s.label}</Label>
                    </HelpTarget>
                    <p className="text-sm text-muted-foreground">{s.description}</p>
                  </div>
                  <Switch
                    id={`notify-${s.kind}`}
                    checked={settings.data.settings[s.kind]}
                    disabled={save.isPending}
                    onCheckedChange={(on) => save.mutate({ settings: { [s.kind]: on } })}
                  />
                </div>
              ))}
            </section>
          ))
        )}
      </CardContent>
    </Card>
  );
}

/** An on/off clinic setting, saved at once. */
function SwitchSetting({ id, label, help, description, on, disabled, onChange }: { id: string; label: string; help: HelpEntry; description: string; on: boolean; disabled: boolean; onChange: (on: boolean) => void }) {
  return (
    <div className="mt-5 flex items-start justify-between gap-4 border-t pt-5 first:mt-0 first:border-t-0 first:pt-0">
      <div className="min-w-0 space-y-0.5">
        <HelpTarget help={help}>
          <Label htmlFor={id}>{label}</Label>
        </HelpTarget>
        <p className="text-sm text-muted-foreground">{description}</p>
      </div>
      <Switch id={id} checked={on} disabled={disabled} onCheckedChange={onChange} />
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
  const valid = text.trim() !== '' && Number.isInteger(n) && n >= min && n <= max;
  const commit = () => {
    if (valid && n !== value) onSave(n);
    else if (!valid) setText(String(value));
  };
  return (
    <div className="mt-5 flex items-start justify-between gap-4 border-t pt-5 first:mt-0 first:border-t-0 first:pt-0">
      <div className="min-w-0 space-y-0.5">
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
        className="w-20 shrink-0"
        value={text}
        disabled={disabled}
        aria-invalid={!valid}
        onChange={(e) => setText(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => e.key === 'Enter' && commit()}
      />
    </div>
  );
}
