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
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { Switch } from '@/components/ui/switch';
import { HOURS_HELP } from '@/components/hours/help';
import { ErrorState, NoAccess, PageHeader } from '@/components/states';
import { AI_CHAT_HELP } from '@/components/ai-chat/help';
import { SETTINGS_HELP } from '@/components/settings/help';
import { JumpBar, NumberSetting, SettingGrid, SettingRow, SettingsBody, SettingsColumns, SettingsSection, SwitchSetting } from '@/components/settings/parts';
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

const SCHEDULING_SECTIONS = [
  { id: 'features', label: 'Features' },
  { id: 'appointment-warnings', label: 'Appointment warnings' },
  { id: 'group-accounts', label: 'Group program accounts' },
  { id: 'supervision-hours', label: 'Supervision hours' },
  { id: 'limits', label: 'Limits and reminders' },
  { id: 'therapist-assistant', label: 'Therapist assistant' },
] as const;

/** Settings → Configuration → Scheduling rules: the scheduling switches and numbers. */
export function SchedulingSettingsPage() {
  const allowed = useCanAll(['users.manage', 'settings.access']);
  const settings = useClinicSettings();
  const save = useSaveSettings();
  if (!allowed) return <NoAccess />;
  const v = settings.data;
  const busy = save.isPending;
  return (
    <SettingsBody>
      <PageHeader compact title="Scheduling rules" description="Clinic-wide rules for booking, recurring sessions and drafts, for everyone." help={SETTINGS_HELP.page} />
      {settings.isError ? (
        <ErrorState message={settings.error.message} onRetry={() => void settings.refetch()} />
      ) : !v ? (
        <SettingsLoading />
      ) : (
        <>
          <JumpBar sections={SCHEDULING_SECTIONS} />
          <SettingsSection id="features" title="Features" help={SETTINGS_HELP.features} description="Switched-off features are hidden and give no warnings. Nothing saved is deleted.">
            <SettingGrid>
              <SwitchSetting
                id="setting-where-they-work"
                label="Where they work"
                help={SETTINGS_HELP.whereTheyWork}
                description="Settings each therapist works in (Clinic, In-home, Online…), and warnings when a session is in another one."
                on={v.whereTheyWork}
                disabled={busy}
                onChange={(whereTheyWork) => save.mutate({ whereTheyWork })}
              />
              <SwitchSetting
                id="setting-siblings-together"
                label="Keep siblings together"
                help={SETTINGS_HELP.siblingsTogether}
                description="Linked brothers and sisters are picked up at the same time, with any services before it. Sessions that aren’t are flagged."
                on={v.siblingsTogether}
                disabled={busy}
                onChange={(siblingsTogether) => save.mutate({ siblingsTogether })}
              />
              <GenderRuleSetting on={v.genderRule} />
              <NumberSetting
                id="setting-notice-days"
                label="Notice days"
                help={HOURS_HELP.noticeDays}
                description="How far ahead time off and new hours should be asked for. Later requests show “Short notice”."
                min={0}
                max={90}
                value={v.noticeDays}
                disabled={busy}
                onSave={(noticeDays) => save.mutate({ noticeDays })}
              />
              <NumberSetting
                id="setting-proposal-hold-days"
                label="Proposal hold days"
                help={PROPOSAL_HELP.holdDays}
                description="How long a proposed schedule holds its therapists’ times while the family decides."
                min={1}
                max={60}
                value={v.proposalHoldDays}
                disabled={busy}
                onSave={(proposalHoldDays) => save.mutate({ proposalHoldDays })}
              />
              <NumberSetting
                id="setting-travel-gap"
                label="Travel time between locations (minutes)"
                help={SETTINGS_HELP.travelGapMinutes}
                description="Time a therapist needs to get from one location to another. Sessions closer than this at different locations are flagged. 0 turns it off."
                min={0}
                max={TRAVEL_GAP_MAX}
                value={v.travelGapMinutes}
                disabled={busy}
                onSave={(travelGapMinutes) => save.mutate({ travelGapMinutes })}
              />
              <NumberSetting
                id="setting-auto-session-weeks"
                label="Weeks of sessions ahead"
                help={SETTINGS_HELP.autoSessionWeeks}
                description="How many weeks ahead the Make sessions ahead job creates sessions from recurring sessions."
                min={1}
                max={12}
                value={v.autoSessionWeeks}
                disabled={busy}
                onSave={(autoSessionWeeks) => save.mutate({ autoSessionWeeks })}
              />
              <SwitchSetting
                id="setting-mark-time-off"
                label="Mark sessions during time off"
                help={SETTINGS_HELP.markTimeOffSessions}
                description="Sessions made while their therapist is on approved time off get the “Therapist time off” status, so you can decide who covers them."
                on={v.markTimeOffSessions}
                disabled={busy}
                onChange={(markTimeOffSessions) => save.mutate({ markTimeOffSessions })}
              />
              <SwitchSetting
                id="setting-mark-client-away"
                label="Keep sessions while a client is away"
                help={SETTINGS_HELP.markClientAwaySessions}
                description="Recurring sessions during a client’s time off go on the schedule as cancelled by the client. Off: they’re left out."
                on={v.markClientAwaySessions}
                disabled={busy}
                onChange={(markClientAwaySessions) => save.mutate({ markClientAwaySessions })}
              />
            </SettingGrid>
          </SettingsSection>
          <SettingsSection id="appointment-warnings" title="Appointment warnings" help={SETTINGS_HELP.appointmentWarnings} description="Which of these checks give a warning. None of them stops a save.">
            <SettingGrid>
              {WARNING_CHECKS.map((c) => (
                <SwitchSetting key={c.key} id={`setting-${c.key}`} label={c.label} help={SETTINGS_HELP[c.key]} description={c.description} on={v[c.key]} disabled={busy} onChange={(on) => save.mutate({ [c.key]: on })} />
              ))}
              <NumberSetting
                id="setting-warning-weeks"
                label="Upcoming warnings: weeks ahead"
                help={SETTINGS_HELP.warningWeeks}
                description="How many weeks of appointments the warnings on client and staff profiles look through."
                min={1}
                max={WARNINGS_MAX_WEEKS}
                value={v.warningWeeks}
                disabled={busy}
                onSave={(warningWeeks) => save.mutate({ warningWeeks })}
              />
            </SettingGrid>
          </SettingsSection>
          <SettingsColumns>
            <GroupAccountsCard />
            <SupervisionCard value={v.supervisionHours} saving={busy} onSave={(supervisionHours) => save.mutate({ supervisionHours })} />
          </SettingsColumns>
          <SettingsSection id="limits" title="Limits and reminders" help={SETTINGS_HELP.timeWindows} description="How far ahead the app looks, how early it reminds you, and how exact booked time has to be.">
            <SettingGrid>
              <NumberSetting
                id="setting-goal-tolerance"
                label="Goal tolerance (minutes)"
                help={SETTINGS_HELP.goalToleranceMinutes}
                description="How far booked time may be from a client’s weekly goal, or a session from its agreed length, and still count as met."
                min={0}
                max={60}
                value={v.goalToleranceMinutes}
                disabled={busy}
                onSave={(goalToleranceMinutes) => save.mutate({ goalToleranceMinutes })}
              />
              <NumberSetting
                id="setting-proposal-check-weeks"
                label="Proposal check weeks"
                help={SETTINGS_HELP.proposalCheckWeeks}
                description="How many weeks a proposed schedule is checked over for time off, last days and bookings."
                min={1}
                max={12}
                value={v.proposalCheckWeeks}
                disabled={busy}
                onSave={(proposalCheckWeeks) => save.mutate({ proposalCheckWeeks })}
              />
              <NumberSetting
                id="setting-resume-reminder"
                label="Paused service reminder (days before)"
                help={SETTINGS_HELP.resumeReminderDays}
                description="How long before a paused service is due back you’re reminded to confirm with the family."
                min={1}
                max={60}
                value={v.resumeReminderDays}
                disabled={busy}
                onSave={(resumeReminderDays) => save.mutate({ resumeReminderDays })}
              />
              <SettingRow
                id="setting-regular-weeks"
                label="Regular without a recurring session"
                help={SETTINGS_HELP.regularWeeks}
                description={`Also counts a client as a therapist’s regular client when they had a session in enough of the last ${REGULAR_WEEKS_OF} weeks. Leave it off while many therapists are away.`}
              >
                <Select value={String(v.regularWeeks)} onValueChange={(n) => save.mutate({ regularWeeks: Number(n) })} disabled={busy}>
                  <SelectTrigger id="setting-regular-weeks" size="sm" className="w-32">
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
              </SettingRow>
              <NumberSetting
                id="setting-leaving-soon"
                label="Leaving soon (days)"
                help={SETTINGS_HELP.leavingSoonDays}
                description="How soon before their last day a therapist is listed as Leaving soon on the Staff page."
                min={1}
                max={180}
                value={v.leavingSoonDays}
                disabled={busy}
                onSave={(leavingSoonDays) => save.mutate({ leavingSoonDays })}
              />
              <NumberSetting
                id="setting-hours-end-soon"
                label="Hours end soon (days)"
                help={SETTINGS_HELP.hoursEndSoonDays}
                description="How soon before a therapist’s weekly hours run out the “Hours end” badge shows."
                min={1}
                max={180}
                value={v.hoursEndSoonDays}
                disabled={busy}
                onSave={(hoursEndSoonDays) => save.mutate({ hoursEndSoonDays })}
              />
            </SettingGrid>
          </SettingsSection>
          <SettingsSection id="therapist-assistant" title="Therapist assistant" help={SETTINGS_HELP.therapistAssistant} description="How therapist assistants cover sessions for clients who need one.">
            <SettingGrid>
              <SettingRow
                id="setting-assistant-coverage"
                label="Therapist assistant attends"
                help={SETTINGS_HELP.assistantCoverage}
                helpCurrent={v.assistantCoverage}
                description="How much of the session the therapist assistant covers."
              >
                <Select value={v.assistantCoverage} disabled={busy} onValueChange={(c) => save.mutate({ assistantCoverage: c as AssistantCoverage })}>
                  <SelectTrigger id="setting-assistant-coverage" size="sm" className="w-40">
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
              </SettingRow>
            </SettingGrid>
          </SettingsSection>
        </>
      )}
    </SettingsBody>
  );
}

function SettingsLoading() {
  return (
    <div className="grid gap-2 @3xl/settings:grid-cols-2" aria-busy="true" aria-label="Loading settings">
      {Array.from({ length: 8 }, (_, i) => (
        <Skeleton key={i} className="h-14 w-full" />
      ))}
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
    <SettingsBody>
      <PageHeader compact title="Ask VitalHIS" description="Whether staff can ask the AI chat questions." help={AI_CHAT_HELP.setting} />
      {settings.isError ? (
        <ErrorState message={settings.error.message} onRetry={() => void settings.refetch()} />
      ) : !settings.data ? (
        <Skeleton className="h-20 w-full" />
      ) : (
        <SettingRow
          id="setting-ai-chat"
          label="Let staff ask questions"
          help={AI_CHAT_HELP.setting}
          description={`An AI chat that answers questions from what each person can already see. It can’t change anything. Questions, and the client names and sessions needed to answer them, are sent to ${ai?.provider ?? 'the AI provider'}. Turn this on only once the clinic has a signed health-privacy agreement with them.`}
          note={ai && !ai.configured && <p className="text-xs text-muted-foreground">Not set up yet: the AI provider, model and key are set on the server first.</p>}
        >
          <Switch id="setting-ai-chat" checked={settings.data.aiChat} disabled={save.isPending || (!settings.data.aiChat && !ai?.configured)} onCheckedChange={(aiChat) => save.mutate({ aiChat })} />
        </SettingRow>
      )}
    </SettingsBody>
  );
}

/** Settings → Configuration → Scheduling → Holidays. */
export function HolidaysSettingsPage() {
  const allowed = useCanAll(['locations.edit', 'settings.access']);
  if (!allowed) return <NoAccess />;
  return (
    <SettingsBody>
      <PageHeader
        compact
        title="Holidays"
        description="Days, or part of a day, the clinic or a location is closed. Nothing is scheduled then."
        help={SETTINGS_HELP.holidays}
      />
      <HolidaysCard />
    </SettingsBody>
  );
}

/** Settings → Configuration → Scheduling → Cancellations. */
export function CancellationsSettingsPage() {
  const allowed = useCanAll(['users.manage', 'settings.access']);
  const settings = useClinicSettings();
  const save = useSaveSettings();
  if (!allowed) return <NoAccess />;
  return (
    <SettingsBody>
      <PageHeader
        compact
        title="Cancellations"
        description="Whether changing a session’s status in VitalHIS updates billing and its cancellation fee service."
        help={SETTINGS_HELP.cancellations}
      />
      <CancellationsCards settings={settings} disabled={save.isPending} onSave={(statusBilling) => save.mutate({ statusBilling })} />
    </SettingsBody>
  );
}

/** Settings → Configuration → Billing → Invoices. */
export function InvoicesSettingsPage() {
  const allowed = useCanAll(['users.manage', 'settings.access']);
  const settings = useClinicSettings();
  const save = useSaveSettings();
  if (!allowed) return <NoAccess />;
  return (
    <SettingsBody>
      <PageHeader compact title="Invoices" tabTitle="Invoice settings" description="What client invoices say, and which sessions stay off them." help={SETTINGS_HELP.invoicing} />
      <InvoicingCards settings={settings} disabled={save.isPending} onSave={(invoicing) => save.mutate({ invoicing })} />
    </SettingsBody>
  );
}

/** Settings → Organization → Sign-in security. */
export function SignInSettingsPage() {
  const allowed = useCanAll(['users.manage', 'settings.access']);
  const settings = useClinicSettings();
  const save = useSaveSettings();
  if (!allowed) return <NoAccess />;
  return (
    <SettingsBody>
      <PageHeader compact title="Sign-in security" description="When the app signs people out on its own, for everyone in the clinic." help={SETTINGS_HELP.signIn} />
      <IdleSignOutCard settings={settings} disabled={save.isPending} onSave={(idleSignOutMinutes) => save.mutate({ idleSignOutMinutes })} />
    </SettingsBody>
  );
}

/** Settings → Configuration → Clockify names. */
export function NameRulesSettingsPage() {
  const allowed = useCanAll(['users.manage', 'settings.access']);
  const settings = useClinicSettings();
  const save = useSaveSettings();
  if (!allowed) return <NoAccess />;
  return (
    <SettingsBody>
      <PageHeader compact title="Clockify names" description="How the app reads Clockify service and tag names." help={SETTINGS_HELP.nameRules} />
      <NameRulesCard settings={settings} disabled={save.isPending} onSave={(nameRules) => save.mutate({ nameRules })} />
    </SettingsBody>
  );
}

/** Settings → Configuration → Notifications. */
export function NotificationSettingsPage() {
  const allowed = useCanAll(['users.manage', 'settings.access']);
  if (!allowed) return <NoAccess />;
  return (
    <SettingsBody>
      <PageHeader compact title="Notifications" description="What owners and admins are told about, in the bell and on the Notifications page." help={SETTINGS_HELP.notifications} />
      <NotificationSettingsCard />
    </SettingsBody>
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
  if (settings.isError) return <ErrorState message={settings.error.message} onRetry={() => void settings.refetch()} />;
  if (!settings.data) return <SettingsLoading />;
  const on = settings.data.settings;
  return (
    <div className="grid items-start gap-x-2 gap-y-3.5 @3xl/settings:grid-cols-2">
      {NOTIFICATION_SETTINGS.map((group) => (
        <section key={group.module} aria-labelledby={`notify-${group.module}`} className="space-y-2">
          <h2 id={`notify-${group.module}`} className="text-base font-semibold">
            {group.module}
          </h2>
          {group.settings.map((s) => (
            <SwitchSetting key={s.kind} id={`notify-${s.kind}`} label={s.label} help={SETTING_HELP[s.kind]} description={s.description} on={on[s.kind]} disabled={save.isPending} onChange={(v) => save.mutate({ settings: { [s.kind]: v } })} />
          ))}
        </section>
      ))}
    </div>
  );
}
