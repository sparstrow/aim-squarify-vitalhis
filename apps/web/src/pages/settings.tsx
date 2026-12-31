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
  { key: 'checkHours', label: 'Therapist’s hours' },
  { key: 'checkWorkLocation', label: 'Where the therapist is' },
  { key: 'checkPendingTimeOff', label: 'Time off waiting for approval' },
  { key: 'checkClientAvailability', label: 'When the client can come' },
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
      <PageHeader compact title="Scheduling rules" help={SETTINGS_HELP.page} />
      {settings.isError ? (
        <ErrorState message={settings.error.message} onRetry={() => void settings.refetch()} />
      ) : !v ? (
        <SettingsLoading />
      ) : (
        <>
          <JumpBar sections={SCHEDULING_SECTIONS} />
          <SettingsSection id="features" title="Features" help={SETTINGS_HELP.features}>
            <SettingGrid>
              <SwitchSetting
                id="setting-where-they-work"
                label="Where they work"
                help={SETTINGS_HELP.whereTheyWork}
                on={v.whereTheyWork}
                disabled={busy}
                onChange={(whereTheyWork) => save.mutate({ whereTheyWork })}
              />
              <SwitchSetting
                id="setting-siblings-together"
                label="Keep siblings together"
                help={SETTINGS_HELP.siblingsTogether}
                on={v.siblingsTogether}
                disabled={busy}
                onChange={(siblingsTogether) => save.mutate({ siblingsTogether })}
              />
              <GenderRuleSetting on={v.genderRule} />
              <NumberSetting
                id="setting-notice-days"
                label="Notice days"
                help={HOURS_HELP.noticeDays}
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
                min={0}
                max={TRAVEL_GAP_MAX}
                value={v.travelGapMinutes}
                disabled={busy}
                onSave={(travelGapMinutes) => save.mutate({ travelGapMinutes })}
              />
              <NumberSetting
                id="setting-in-home-travel"
                label="Travel time between clinic and in-home (minutes)"
                help={SETTINGS_HELP.inHomeTravelMinutes}
                min={0}
                max={TRAVEL_GAP_MAX}
                value={v.inHomeTravelMinutes}
                disabled={busy}
                onSave={(inHomeTravelMinutes) => save.mutate({ inHomeTravelMinutes })}
              />
              <NumberSetting
                id="setting-auto-session-weeks"
                label="Weeks of sessions ahead"
                help={SETTINGS_HELP.autoSessionWeeks}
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
                on={v.markTimeOffSessions}
                disabled={busy}
                onChange={(markTimeOffSessions) => save.mutate({ markTimeOffSessions })}
              />
              <SwitchSetting
                id="setting-mark-client-away"
                label="Keep sessions while a client is away"
                help={SETTINGS_HELP.markClientAwaySessions}
                on={v.markClientAwaySessions}
                disabled={busy}
                onChange={(markClientAwaySessions) => save.mutate({ markClientAwaySessions })}
              />
            </SettingGrid>
          </SettingsSection>
          <SettingsSection id="appointment-warnings" title="Appointment warnings" help={SETTINGS_HELP.appointmentWarnings}>
            <SettingGrid>
              {WARNING_CHECKS.map((c) => (
                <SwitchSetting key={c.key} id={`setting-${c.key}`} label={c.label} help={SETTINGS_HELP[c.key]} on={v[c.key]} disabled={busy} onChange={(on) => save.mutate({ [c.key]: on })} />
              ))}
              <NumberSetting
                id="setting-warning-weeks"
                label="Upcoming warnings: weeks ahead"
                help={SETTINGS_HELP.warningWeeks}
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
          <SettingsSection id="limits" title="Limits and reminders" help={SETTINGS_HELP.timeWindows}>
            <SettingGrid>
              <NumberSetting
                id="setting-goal-tolerance"
                label="Goal tolerance (minutes)"
                help={SETTINGS_HELP.goalToleranceMinutes}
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
                min={1}
                max={180}
                value={v.hoursEndSoonDays}
                disabled={busy}
                onSave={(hoursEndSoonDays) => save.mutate({ hoursEndSoonDays })}
              />
            </SettingGrid>
          </SettingsSection>
          <SettingsSection id="therapist-assistant" title="Therapist assistant" help={SETTINGS_HELP.therapistAssistant}>
            <SettingGrid>
              <SettingRow
                id="setting-assistant-coverage"
                label="Therapist assistant attends"
                help={SETTINGS_HELP.assistantCoverage}
                helpCurrent={v.assistantCoverage}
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
      <PageHeader compact title="Ask VitalHIS" help={AI_CHAT_HELP.setting} />
      {settings.isError ? (
        <ErrorState message={settings.error.message} onRetry={() => void settings.refetch()} />
      ) : !settings.data ? (
        <Skeleton className="h-20 w-full" />
      ) : (
        <SettingRow
          id="setting-ai-chat"
          label="Let staff ask questions"
          help={AI_CHAT_HELP.setting}
          note={
            <p className="text-xs text-muted-foreground">
              {ai && !ai.configured ? 'Not set up yet: the AI provider, model and key are set on the server first.' : `Only with a signed health-privacy agreement with ${ai?.provider ?? 'the AI provider'}.`}
            </p>
          }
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
        help={SETTINGS_HELP.cancellations}
      />
      <CancellationsCards settings={settings} disabled={save.isPending} onSave={(statusBilling, done) => save.mutate({ statusBilling }, { onSuccess: done })} />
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
      <PageHeader compact title="Invoices" tabTitle="Invoice settings" help={SETTINGS_HELP.invoicing} />
      <InvoicingCards settings={settings} disabled={save.isPending} onSave={(invoicing, done) => save.mutate({ invoicing }, { onSuccess: done })} />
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
      <PageHeader compact title="Sign-in security" help={SETTINGS_HELP.signIn} />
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
      <PageHeader compact title="Clockify names" help={SETTINGS_HELP.nameRules} />
      <NameRulesCard settings={settings} disabled={save.isPending} onSave={(nameRules, done) => save.mutate({ nameRules }, { onSuccess: done })} />
    </SettingsBody>
  );
}

/** Settings → Configuration → Notifications. */
export function NotificationSettingsPage() {
  const allowed = useCanAll(['users.manage', 'settings.access']);
  if (!allowed) return <NoAccess />;
  return (
    <SettingsBody>
      <PageHeader compact title="Notifications" help={SETTINGS_HELP.notifications} />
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
            <SwitchSetting key={s.kind} id={`notify-${s.kind}`} label={s.label} help={SETTING_HELP[s.kind]} on={on[s.kind]} disabled={save.isPending} onChange={(v) => save.mutate({ settings: { [s.kind]: v } })} />
          ))}
        </section>
      ))}
    </div>
  );
}
