import { Fragment, useState } from 'react';
import { DEFAULT_NAME_RULES, NAME_RULE_LIST_MAX, NAME_RULE_WORD_MAX, SESSION_TYPES, SESSION_TYPE_LABELS, THERAPIES, THERAPY_LABELS, WORK_SETTINGS, WORK_SETTING_LABELS, normName, type ClinicSettings, type NameRules, type WorkSetting } from '@vitalhis/shared';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { ErrorState } from '@/components/states';
import { HelpTarget } from '@/components/help/help-target';
import type { HelpEntry } from '@/components/help/types';
import { SETTINGS_HELP } from './help';

type ListKey = 'supervisionServices' | 'cancellationServices' | 'cancellationTags' | 'feeServices' | 'cancelledStatuses' | 'unconfirmedStatuses' | 'therapistCancelStatuses';

/**
 * Settings → Name rules: how the app reads Clockify service and tag names (the assistant's service,
 * cancellations, fees, session settings). Each field saves when it loses focus.
 */
export function NameRulesCard({
  settings,
  disabled,
  onSave,
}: {
  settings: { data?: ClinicSettings; isError: boolean; error: Error | null; refetch: () => unknown };
  disabled: boolean;
  onSave: (nameRules: NameRules) => void;
}) {
  const rules = settings.data?.nameRules;
  const isDefault = !!rules && JSON.stringify(rules) === JSON.stringify(DEFAULT_NAME_RULES);
  return (
    <Card className="max-w-2xl">
      <CardHeader>
        <CardTitle>
          <HelpTarget help={SETTINGS_HELP.nameRules}>Name rules</HelpTarget>
        </CardTitle>
        <CardDescription>How the app reads Clockify service and tag names. Change them if your names in Clockify are different.</CardDescription>
      </CardHeader>
      <CardContent>
        {settings.isError ? (
          <ErrorState message={settings.error?.message ?? 'Couldn’t load settings.'} onRetry={() => void settings.refetch()} />
        ) : !rules ? (
          <Skeleton className="h-40 w-full" />
        ) : (
          <div className="space-y-5">
            <Row id="rule-assistant-service" label="Therapist assistant service" help={SETTINGS_HELP.assistantService} description="The exact name of the assistant’s own service.">
              <TextField
                id="rule-assistant-service"
                value={rules.assistantService}
                disabled={disabled}
                maxLength={120}
                onSave={(assistantService) => onSave({ ...rules, assistantService })}
              />
            </Row>
            {(
              [
                ['supervisionServices', 'Supervision: services starting with', 'They sit in on another session of the client, so it isn’t a double booking.'],
                ['cancellationServices', 'Cancelled: services starting with', 'Cancellation fees: the session was cancelled.'],
                ['cancellationTags', 'Cancelled: tags starting with', 'Older sessions with one of these tags were cancelled.'],
                ['feeServices', 'Other fees: services starting with', 'Fees that aren’t a therapy service.'],
              ] as const
            ).map(([key, label, description]) => (
              <Row key={key} id={`rule-${key}`} label={label} help={SETTINGS_HELP[key]} description={description}>
                <ListField id={`rule-${key}`} value={rules[key as ListKey]} disabled={disabled} onSave={(v) => onSave({ ...rules, [key]: v })} />
              </Row>
            ))}
            <section className="space-y-4 border-t pt-5">
              <HelpTarget help={SETTINGS_HELP.statusRules}>
                <h3 className="text-sm font-medium">Session status</h3>
              </HelpTarget>
              <div className="space-y-5">
                <Row
                  id="rule-completed-status"
                  label="Completed status"
                  help={SETTINGS_HELP.completedStatus}
                  description="The exact name of the status that means the session went as planned."
                >
                  <TextField
                    id="rule-completed-status"
                    value={rules.completedStatus}
                    disabled={disabled}
                    maxLength={NAME_RULE_WORD_MAX}
                    onSave={(completedStatus) => onSave({ ...rules, completedStatus })}
                  />
                </Row>
                <Row
                  id="rule-holiday-status"
                  label="Holiday status"
                  help={SETTINGS_HELP.holidayStatus}
                  description="The exact name of the status for sessions on a day the clinic is closed."
                >
                  <TextField
                    id="rule-holiday-status"
                    value={rules.holidayStatus}
                    disabled={disabled}
                    maxLength={NAME_RULE_WORD_MAX}
                    onSave={(holidayStatus) => onSave({ ...rules, holidayStatus })}
                  />
                </Row>
                <Row
                  id="rule-holiday-tag"
                  label="Holiday tag"
                  help={SETTINGS_HELP.holidayTag}
                  description="The exact name of the tag those sessions get when the app makes them."
                >
                  <TextField
                    id="rule-holiday-tag"
                    value={rules.holidayTag}
                    disabled={disabled}
                    maxLength={NAME_RULE_WORD_MAX}
                    onSave={(holidayTag) => onSave({ ...rules, holidayTag })}
                  />
                </Row>
                <Row
                  id="rule-therapist-off-status"
                  label="Therapist time off status"
                  help={SETTINGS_HELP.therapistOffStatus}
                  description="The exact name of the status for sessions during their therapist’s time off."
                >
                  <TextField
                    id="rule-therapist-off-status"
                    value={rules.therapistOffStatus}
                    disabled={disabled}
                    maxLength={NAME_RULE_WORD_MAX}
                    onSave={(therapistOffStatus) => onSave({ ...rules, therapistOffStatus })}
                  />
                </Row>
                {(
                  [
                    ['cancelledStatuses', 'Cancelled: statuses starting with', 'A session with one of these statuses was cancelled.'],
                    ['unconfirmedStatuses', 'Unconfirmed: statuses starting with', 'A session with one of these statuses still needs confirming.'],
                    ['therapistCancelStatuses', 'Therapist cancelled: statuses starting with', 'The therapist, not the family, cancelled a session with one of these.'],
                  ] as const
                ).map(([key, label, description]) => (
                  <Row key={key} id={`rule-${key}`} label={label} help={SETTINGS_HELP[key]} description={`${description} One per line.`} wide>
                    <ListField lines id={`rule-${key}`} value={rules[key as ListKey]} disabled={disabled} onSave={(v) => onSave({ ...rules, [key]: v })} />
                  </Row>
                ))}
              </div>
            </section>
            <section className="space-y-3 border-t pt-5">
              <HelpTarget help={SETTINGS_HELP.sessionTypeRules}>
                <h3 className="text-sm font-medium">Session type</h3>
              </HelpTarget>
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
                      onSave={(v) => onSave({ ...rules, sessionTypes: { ...rules.sessionTypes, [t]: v } })}
                    />
                  </Fragment>
                ))}
              </div>
              <Row id="rule-coverageTags" label="Coverage: tags" help={SETTINGS_HELP.coverageTags} description="Tags that said coverage before the field, for older sessions.">
                <ListField id="rule-coverageTags" value={rules.coverageTags} disabled={disabled} onSave={(coverageTags) => onSave({ ...rules, coverageTags })} />
              </Row>
            </section>
            <section className="space-y-3 border-t pt-5">
              <HelpTarget help={SETTINGS_HELP.therapyRules}>
                <h3 className="text-sm font-medium">Therapies</h3>
              </HelpTarget>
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
                      onSave={(v) => onSave({ ...rules, therapyWords: { ...rules.therapyWords, [t]: v } })}
                    />
                  </Fragment>
                ))}
              </div>
            </section>
            <section className="space-y-3 border-t pt-5">
              <HelpTarget help={SETTINGS_HELP.settingRules}>
                <h3 className="text-sm font-medium">Session settings</h3>
              </HelpTarget>
              <div className="grid grid-cols-[6rem_1fr_1fr] items-center gap-x-3 gap-y-2 text-sm max-sm:grid-cols-1">
                <span className="max-sm:hidden" />
                <span className="text-xs text-muted-foreground max-sm:hidden">Words in the service name</span>
                <span className="text-xs text-muted-foreground max-sm:hidden">Tags</span>
                {WORK_SETTINGS.map((s: WorkSetting) => (
                  <SettingRow key={s} setting={s} rules={rules} disabled={disabled} onSave={onSave} />
                ))}
              </div>
            </section>
            <div className="flex justify-end border-t pt-4">
              <Button variant="outline" size="sm" disabled={disabled || isDefault} onClick={() => onSave(DEFAULT_NAME_RULES)}>
                Restore defaults
              </Button>
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

function SettingRow({ setting, rules, disabled, onSave }: { setting: WorkSetting; rules: NameRules; disabled: boolean; onSave: (r: NameRules) => void }) {
  const label = WORK_SETTING_LABELS[setting];
  return (
    <>
      <span className="font-medium">{label}</span>
      <ListField
        id={`rule-words-${setting}`}
        ariaLabel={`${label}: words in the service name`}
        value={rules.settingWords[setting]}
        disabled={disabled}
        onSave={(v) => onSave({ ...rules, settingWords: { ...rules.settingWords, [setting]: v } })}
      />
      <ListField
        id={`rule-tags-${setting}`}
        ariaLabel={`${label}: tags`}
        value={rules.settingTags[setting]}
        disabled={disabled}
        onSave={(v) => onSave({ ...rules, settingTags: { ...rules.settingTags, [setting]: v } })}
      />
    </>
  );
}

/** `wide`: the field under its label at full width, for long names. */
export function Row({ id, label, help, helpCurrent, description, wide, children }: { id: string; label: string; help: HelpEntry; helpCurrent?: string; description: string; wide?: boolean; children: React.ReactNode }) {
  return (
    <div className="@container">
      <div className={wide ? 'space-y-2' : 'flex items-start justify-between gap-4 @max-md:flex-col'}>
        <div className="min-w-0 space-y-0.5">
          <HelpTarget help={help} current={helpCurrent}>
            <Label htmlFor={id}>{label}</Label>
          </HelpTarget>
          <p className="text-sm text-muted-foreground">{description}</p>
        </div>
        <div className={wide ? undefined : 'w-64 shrink-0 @max-md:w-full'}>{children}</div>
      </div>
    </div>
  );
}

/** One name, saved on blur or Enter; an empty or unchanged value goes back to the saved one. */
export function TextField({ id, value, disabled, maxLength, onSave }: { id: string; value: string; disabled: boolean; maxLength: number; onSave: (v: string) => void }) {
  const [text, setText] = useState(value);
  const [shown, setShown] = useState(value);
  if (value !== shown) {
    // Saved elsewhere (or restored): show the new value.
    setShown(value);
    setText(value);
  }
  const valid = normName(text) !== '' && text.trim().length <= maxLength;
  const commit = () => {
    if (!valid) setText(value);
    else if (text.trim() !== value) onSave(text.trim());
  };
  return (
    <Input
      id={id}
      value={text}
      maxLength={maxLength}
      disabled={disabled}
      aria-invalid={!valid}
      onChange={(e) => setText(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => e.key === 'Enter' && commit()}
    />
  );
}

const splitList = (text: string) =>
  text
    .split(/[\n,]/)
    .map((w) => w.trim())
    .filter(Boolean);

/** A comma-separated list of names, saved on blur or Enter. */
/** `lines`: one name per line, for long names; otherwise separated by commas. */
export function ListField({ id, ariaLabel, value, disabled, lines, onSave }: { id: string; ariaLabel?: string; value: readonly string[]; disabled: boolean; lines?: boolean; onSave: (v: string[]) => void }) {
  const joined = value.join(lines ? '\n' : ', ');
  const [text, setText] = useState(joined);
  const [shown, setShown] = useState(joined);
  if (joined !== shown) {
    setShown(joined);
    setText(joined);
  }
  const items = splitList(text);
  const valid = items.length <= NAME_RULE_LIST_MAX && items.every((w) => w.length <= NAME_RULE_WORD_MAX && normName(w) !== '');
  const commit = () => {
    if (!valid) setText(joined);
    else if (items.join() !== value.join()) onSave(items);
    else setText(joined);
  };
  if (lines)
    return (
      <Textarea
        id={id}
        aria-label={ariaLabel}
        value={text}
        rows={2}
        placeholder="None"
        disabled={disabled}
        aria-invalid={!valid}
        className="field-sizing-content min-h-9"
        onChange={(e) => setText(e.target.value)}
        onBlur={commit}
      />
    );
  return (
    <Input
      id={id}
      aria-label={ariaLabel}
      value={text}
      placeholder="None"
      disabled={disabled}
      aria-invalid={!valid}
      onChange={(e) => setText(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => e.key === 'Enter' && commit()}
    />
  );
}
