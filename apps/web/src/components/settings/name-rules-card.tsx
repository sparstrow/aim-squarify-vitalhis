import { Fragment } from 'react';
import { DEFAULT_NAME_RULES, NAME_RULE_WORD_MAX, SESSION_TYPES, SESSION_TYPE_LABELS, THERAPIES, THERAPY_LABELS, WORK_SETTINGS, WORK_SETTING_LABELS, type ClinicSettings, type NameRules, type WorkSetting } from '@vitalhis/shared';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { ErrorState } from '@/components/states';
import { HelpTarget } from '@/components/help/help-target';
import type { HelpEntry } from '@/components/help/types';
import { DraftButtons, ListField, TextField, useSettingsDraft, type SettingsDraft } from './draft';
import { SETTINGS_HELP } from './help';
import { JumpBar, SettingsCard, SettingsColumns } from './parts';

const SECTIONS = [
  { id: 'name-rules', label: 'Name rules' },
  { id: 'name-types', label: 'Session type' },
  { id: 'name-therapies', label: 'Therapies' },
  { id: 'name-status', label: 'Session status' },
  { id: 'name-settings', label: 'Session settings' },
] as const;


/**
 * Settings → Name rules: how the app reads Clockify service and tag names (the assistant's service,
 * cancellations, fees, session settings). Saved together with Save changes.
 */
export function NameRulesCard({
  settings,
  disabled,
  onSave,
}: {
  settings: { data?: ClinicSettings; isError: boolean; error: Error | null; refetch: () => unknown };
  disabled: boolean;
  onSave: (nameRules: NameRules, done: () => void) => void;
}) {
  if (settings.isError) return <ErrorState message={settings.error?.message ?? 'Couldn’t load settings.'} onRetry={() => void settings.refetch()} />;
  if (!settings.data) return <Skeleton className="h-96 w-full" />;
  return <NameRulesForm saved={settings.data.nameRules} disabled={disabled} onSave={onSave} />;
}

function NameRulesForm({ saved, disabled, onSave }: { saved: NameRules; disabled: boolean; onSave: (nameRules: NameRules, done: () => void) => void }) {
  const draft = useSettingsDraft(saved);
  const rules = draft.value;
  const isDefault = JSON.stringify(rules) === JSON.stringify(DEFAULT_NAME_RULES);
  return (
    <>
      <JumpBar
        sections={SECTIONS}
        end={
          <>
            {!draft.dirty && (
              <Button variant="outline" size="sm" className="shrink-0" disabled={disabled || isDefault} onClick={() => draft.replace(DEFAULT_NAME_RULES)}>
                Restore defaults
              </Button>
            )}
            <DraftButtons draft={draft} saving={disabled} onSave={() => onSave(rules, draft.clear)} />
          </>
        }
      />
      <SettingsColumns key={draft.epoch}>
        <>
          <SettingsCard id="name-rules" title="Name rules" help={SETTINGS_HELP.nameRules}>
            <Row id="rule-assistant-service" label="Therapist assistant service" help={SETTINGS_HELP.assistantService}>
              <TextField
                id="rule-assistant-service"
                value={rules.assistantService}
                disabled={disabled}
                maxLength={120}
                onEdit={draft.edit('assistantService')}
              />
            </Row>
            {(
              [
                ['supervisionServices', 'Supervision: services starting with'],
                ['cancellationServices', 'Cancelled: services starting with'],
                ['cancellationTags', 'Cancelled: tags starting with'],
                ['feeServices', 'Other fees: services starting with'],
              ] as const
            ).map(([key, label]) => (
              <Row key={key} id={`rule-${key}`} label={label} help={SETTINGS_HELP[key]}>
                <ListField id={`rule-${key}`} value={rules[key]} disabled={disabled} onEdit={draft.edit(key)} />
              </Row>
            ))}
          </SettingsCard>
          <SettingsCard id="name-types" title="Session type" help={SETTINGS_HELP.sessionTypeRules}>
              <div className="grid grid-cols-[6rem_1fr] items-center gap-x-3 gap-y-2 text-sm max-sm:grid-cols-1">
                <span className="max-sm:hidden" />
                <span className="text-xs text-muted-foreground max-sm:hidden">Options in Clockify’s Session Type field</span>
                {SESSION_TYPES.map((t) => (
                  <Fragment key={t}>
                    <span className="font-medium">{SESSION_TYPE_LABELS[t]}</span>
                    <ListField
                      id={`rule-type-${t}`}
                      ariaLabel={`${SESSION_TYPE_LABELS[t]}: options in Clockify`}
                      value={rules.sessionTypes[t]}
                      disabled={disabled}
                      onEdit={(v) => draft.put(`sessionTypes.${t}`, v && { sessionTypes: { ...rules.sessionTypes, [t]: v } })}
                    />
                  </Fragment>
                ))}
              </div>
              <Row id="rule-coverageTags" label="Coverage: tags" help={SETTINGS_HELP.coverageTags}>
                <ListField id="rule-coverageTags" value={rules.coverageTags} disabled={disabled} onEdit={draft.edit('coverageTags')} />
              </Row>
          </SettingsCard>
          <SettingsCard id="name-therapies" title="Therapies" help={SETTINGS_HELP.therapyRules}>
              <div className="grid grid-cols-[6rem_1fr] items-center gap-x-3 gap-y-2 text-sm max-sm:grid-cols-1">
                <span className="max-sm:hidden" />
                <span className="text-xs text-muted-foreground max-sm:hidden">Words in the discipline or service name</span>
                {THERAPIES.map((t) => (
                  <Fragment key={t}>
                    <span className="font-medium">{THERAPY_LABELS[t]}</span>
                    <ListField
                      id={`rule-therapy-${t}`}
                      ariaLabel={`${THERAPY_LABELS[t]}: words in the name`}
                      value={rules.therapyWords[t]}
                      disabled={disabled}
                      onEdit={(v) => draft.put(`therapyWords.${t}`, v && { therapyWords: { ...rules.therapyWords, [t]: v } })}
                    />
                  </Fragment>
                ))}
              </div>
          </SettingsCard>
        </>
        <>
          <SettingsCard id="name-status" title="Session status" help={SETTINGS_HELP.statusRules}>
            <Row
              id="rule-completed-status"
              label="Completed status"
              help={SETTINGS_HELP.completedStatus}
            >
              <TextField
                id="rule-completed-status"
                value={rules.completedStatus}
                disabled={disabled}
                maxLength={NAME_RULE_WORD_MAX}
                onEdit={draft.edit('completedStatus')}
              />
            </Row>
            <Row
              id="rule-holiday-status"
              label="Holiday status"
              help={SETTINGS_HELP.holidayStatus}
            >
              <TextField
                id="rule-holiday-status"
                value={rules.holidayStatus}
                disabled={disabled}
                maxLength={NAME_RULE_WORD_MAX}
                onEdit={draft.edit('holidayStatus')}
              />
            </Row>
            <Row
              id="rule-holiday-tag"
              label="Holiday tag"
              help={SETTINGS_HELP.holidayTag}
            >
              <TextField
                id="rule-holiday-tag"
                value={rules.holidayTag}
                disabled={disabled}
                maxLength={NAME_RULE_WORD_MAX}
                onEdit={draft.edit('holidayTag')}
              />
            </Row>
            <Row
              id="rule-therapist-off-status"
              label="Therapist time off status"
              help={SETTINGS_HELP.therapistOffStatus}
            >
              <TextField
                id="rule-therapist-off-status"
                value={rules.therapistOffStatus}
                disabled={disabled}
                maxLength={NAME_RULE_WORD_MAX}
                onEdit={draft.edit('therapistOffStatus')}
              />
            </Row>
            {(
              [
                ['cancelledStatuses', 'Cancelled: statuses starting with'],
                ['unconfirmedStatuses', 'Unconfirmed: statuses starting with'],
                ['therapistCancelStatuses', 'Therapist cancelled: statuses starting with'],
              ] as const
            ).map(([key, label]) => (
              <Row key={key} id={`rule-${key}`} label={label} help={SETTINGS_HELP[key]} wide>
                <ListField lines id={`rule-${key}`} value={rules[key]} disabled={disabled} onEdit={draft.edit(key)} />
              </Row>
            ))}
          </SettingsCard>
          <SettingsCard id="name-settings" title="Session settings" help={SETTINGS_HELP.settingRules}>
              <div className="grid grid-cols-[6rem_1fr_1fr] items-center gap-x-3 gap-y-2 text-sm max-sm:grid-cols-1">
                <span className="max-sm:hidden" />
                <span className="text-xs text-muted-foreground max-sm:hidden">Words in the service name</span>
                <span className="text-xs text-muted-foreground max-sm:hidden">Tags</span>
                {WORK_SETTINGS.map((s: WorkSetting) => (
                  <SettingRow key={s} setting={s} draft={draft} disabled={disabled} />
                ))}
              </div>
          </SettingsCard>
        </>
      </SettingsColumns>
    </>
  );
}

function SettingRow({ setting, draft, disabled }: { setting: WorkSetting; draft: SettingsDraft<NameRules>; disabled: boolean }) {
  const rules = draft.value;
  const label = WORK_SETTING_LABELS[setting];
  return (
    <>
      <span className="font-medium">{label}</span>
      <ListField
        id={`rule-words-${setting}`}
        ariaLabel={`${label}: words in the service name`}
        value={rules.settingWords[setting]}
        disabled={disabled}
        onEdit={(v) => draft.put(`settingWords.${setting}`, v && { settingWords: { ...rules.settingWords, [setting]: v } })}
      />
      <ListField
        id={`rule-tags-${setting}`}
        ariaLabel={`${label}: tags`}
        value={rules.settingTags[setting]}
        disabled={disabled}
        onEdit={(v) => draft.put(`settingTags.${setting}`, v && { settingTags: { ...rules.settingTags, [setting]: v } })}
      />
    </>
  );
}

/** `wide`: the field under its label at full width, for long names. */
export function Row({ id, label, help, helpCurrent, wide, children }: { id: string; label: string; help: HelpEntry; helpCurrent?: string; wide?: boolean; children: React.ReactNode }) {
  return (
    <div className="@container">
      <div className={wide ? 'space-y-1.5' : 'flex items-center justify-between gap-4 @max-md:flex-col @max-md:items-start @max-md:gap-1.5'}>
        <div className="min-w-0 space-y-0.5">
          <HelpTarget help={help} current={helpCurrent}>
            <Label htmlFor={id}>{label}</Label>
          </HelpTarget>
        </div>
        <div className={wide ? undefined : 'w-56 shrink-0 @max-md:w-full'}>{children}</div>
      </div>
    </div>
  );
}
