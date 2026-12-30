import { useState } from 'react';
import { ArrowRight, Plus, Trash2 } from 'lucide-react';
import {
  DEFAULT_STATUS_BILLING,
  FEE_RULES_MAX,
  FREE_COVERS,
  NAME_RULE_WORD_MAX,
  normName,
  type ClinicSettings,
  type StatusBilling,
} from '@vitalhis/shared';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { Switch } from '@/components/ui/switch';
import { ErrorState } from '@/components/states';
import { HelpTarget } from '@/components/help/help-target';
import { DraftButtons, ListField, NumberField, TextField, useSettingsDraft, type SettingsDraft } from './draft';
import { SETTINGS_HELP } from './help';
import { Row } from './name-rules-card';
import { JumpBar, SettingsCard, SettingsColumns } from './parts';

const SECTIONS = [
  { id: 'cancel-policy', label: 'Cancellation policy' },
  { id: 'cancel-statuses', label: 'What each status does' },
  { id: 'cancel-charge', label: 'Late cancellation charge' },
  { id: 'cancel-free', label: 'Free cancellations' },
  { id: 'cancel-client', label: 'Client cancellations' },
  { id: 'cancel-fees', label: 'Fee services' },
] as const;

const FREE_COVERS_LABELS: Record<(typeof FREE_COVERS)[number], string> = {
  day: 'The whole day',
  session: 'One session',
};

let rowKeySeq = 1;

interface FeeRowState {
  key: number;
  /** Was a rule when the page opened. */
  saved: boolean;
  service: string;
  fee: string;
  /** Someone has left the row: say what's wrong with it. */
  left: boolean;
}

const FEE_NAME_MAX = 120;

/**
 * Settings → Configuration → Scheduling → Cancellations: how changing a session's status in
 * VitalHIS sets billable and the cancellation fee service.
 */
export function CancellationsCards({
  settings,
  disabled,
  onSave,
}: {
  settings: { data?: ClinicSettings; isError: boolean; error: Error | null; refetch: () => unknown };
  disabled: boolean;
  onSave: (statusBilling: StatusBilling, done: () => void) => void;
}) {
  if (settings.isError) {
    return (
      <ErrorState message={settings.error?.message ?? 'Couldn’t load settings.'} onRetry={() => void settings.refetch()} />
    );
  }
  if (!settings.data) {
    return (
      <div className="space-y-3">
        <Skeleton className="h-32 w-full" />
        <Skeleton className="h-48 w-full" />
        <Skeleton className="h-56 w-full" />
        <Skeleton className="h-64 w-full" />
      </div>
    );
  }
  return <CancellationsForm saved={settings.data.statusBilling} disabled={disabled} onSave={onSave} />;
}

/** Edited as a whole and saved with Save changes: every field here changes what families are billed. */
function CancellationsForm({ saved, disabled, onSave }: { saved: StatusBilling; disabled: boolean; onSave: (statusBilling: StatusBilling, done: () => void) => void }) {
  const draft = useSettingsDraft(saved);
  const rules = draft.value;

  return (
    <>
      <JumpBar sections={SECTIONS} end={<DraftButtons draft={draft} saving={disabled} onSave={() => onSave(rules, draft.clear)} />} />
      <SettingsColumns key={`fields-${draft.epoch}`}>
        <>
          <SettingsCard id="cancel-policy" title="Cancellation policy" help={SETTINGS_HELP.cancellations}>
              <div className="flex items-start justify-between gap-4">
                <div className="min-w-0 space-y-0.5">
                  <HelpTarget help={SETTINGS_HELP.statusBillingEnabled}>
                    <Label htmlFor="setting-status-billing-enabled">Set billing from the session status</Label>
                  </HelpTarget>
                </div>
                <Switch
                  id="setting-status-billing-enabled"
                  checked={rules.enabled}
                  disabled={disabled}
                  onCheckedChange={draft.edit('enabled')}
                />
              </div>
          </SettingsCard>
          <SettingsCard id="cancel-statuses" title="What each status does" help={SETTINGS_HELP.cancellationStatuses}>
              <Row
                id="cancel-not-billed"
                label="Not billed: statuses starting with"
                help={SETTINGS_HELP.notBilledStatuses}
                wide
              >
                <ListField
                  lines
                  id="cancel-not-billed"
                  value={rules.notBilled}
                  disabled={disabled}
                  onEdit={draft.edit('notBilled')}
                />
              </Row>
              <Row
                id="cancel-late-fee"
                label="Late cancellation: statuses starting with"
                help={SETTINGS_HELP.lateFeeStatuses}
                wide
              >
                <ListField
                  lines
                  id="cancel-late-fee"
                  value={rules.lateFee}
                  disabled={disabled}
                  onEdit={draft.edit('lateFee')}
                />
              </Row>
          </SettingsCard>
          <SettingsCard id="cancel-charge" title="Late cancellation charge" help={SETTINGS_HELP.latePercent}>
              <Row
                id="cancel-late-percent"
                label="Percentage of the normal price"
                help={SETTINGS_HELP.latePercent}
              >
                <NumberField
                  id="cancel-late-percent"
                  value={rules.latePercent}
                  min={0}
                  max={100}
                  disabled={disabled}
                  onEdit={draft.edit('latePercent')}
                />
              </Row>
          </SettingsCard>
        </>
        <>
          <SettingsCard id="cancel-free" title="Free cancellations" help={SETTINGS_HELP.freeCancellations}>
              <Row
                id="cancel-free-per-month"
                label="Free cancellations per month"
                help={SETTINGS_HELP.freePerMonth}
              >
                <NumberField
                  id="cancel-free-per-month"
                  value={rules.freePerMonth}
                  min={0}
                  max={31}
                  disabled={disabled}
                  onEdit={draft.edit('freePerMonth')}
                />
              </Row>
              <Row
                id="cancel-free-covers"
                label="One free cancellation covers"
                help={SETTINGS_HELP.freeCovers}
                helpCurrent={rules.freeCovers}
              >
                <Select
                  value={rules.freeCovers}
                  disabled={disabled}
                  onValueChange={(v) => draft.edit('freeCovers')(v as StatusBilling['freeCovers'])}
                >
                  <SelectTrigger id="cancel-free-covers" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {FREE_COVERS.map((c) => (
                      <SelectItem key={c} value={c}>
                        {FREE_COVERS_LABELS[c]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Row>
              <Row
                wide
                id="cancel-free-status"
                label="Free cancellation status"
                help={SETTINGS_HELP.freeStatus}
              >
                <TextField
                  id="cancel-free-status"
                  value={rules.freeStatus}
                  disabled={disabled}
                  maxLength={NAME_RULE_WORD_MAX}
                  onEdit={draft.edit('freeStatus')}
                />
              </Row>
          </SettingsCard>
          <SettingsCard id="cancel-client" title="Client cancellations" help={SETTINGS_HELP.clientCancellations}>
              <Row
                id="cancel-notice-hours"
                label="Notice needed (hours)"
                help={SETTINGS_HELP.noticeHours}
              >
                <NumberField
                  id="cancel-notice-hours"
                  value={rules.noticeHours}
                  min={1}
                  max={168}
                  disabled={disabled}
                  onEdit={draft.edit('noticeHours')}
                />
              </Row>
              <Row
                wide
                id="cancel-client-status"
                label="Status with enough notice"
                help={SETTINGS_HELP.clientCancelStatus}
              >
                <TextField
                  id="cancel-client-status"
                  value={rules.clientCancelStatus}
                  disabled={disabled}
                  maxLength={NAME_RULE_WORD_MAX}
                  onEdit={draft.edit('clientCancelStatus')}
                />
              </Row>
              <Row
                wide
                id="cancel-client-late-status"
                label="Status with short notice"
                help={SETTINGS_HELP.clientLateStatus}
              >
                <TextField
                  id="cancel-client-late-status"
                  value={rules.clientLateStatus}
                  disabled={disabled}
                  maxLength={NAME_RULE_WORD_MAX}
                  onEdit={draft.edit('clientLateStatus')}
                />
              </Row>
          </SettingsCard>
        </>
      </SettingsColumns>
      <FeeRulesCard key={`fees-${draft.epoch}`} draft={draft} disabled={disabled} />
    </>
  );
}

const newRow = (service = '', fee = '', saved = false): FeeRowState => ({ key: rowKeySeq++, saved, service, fee, left: saved });

/** What's wrong with a row, or null. An empty new row isn't a rule yet. */
function feeProblem(row: FeeRowState, rows: FeeRowState[]): string | null {
  const service = row.service.trim();
  const fee = row.fee.trim();
  if (!service && !fee) return row.saved ? 'Fill in both the service and its fee service, or remove the row.' : null;
  if (!service || !fee) return 'Fill in both the service and its fee service.';
  if (normName(service) === '' || normName(fee) === '') return 'Use letters or numbers.';
  if (rows.some((r) => r.key !== row.key && normName(r.service) === normName(service))) return 'That service already has a cancellation fee rule.';
  return null;
}

function FeeRulesCard({ draft, disabled }: { draft: SettingsDraft<StatusBilling>; disabled: boolean }) {
  const rules = draft.value;
  const isDefaultRules = JSON.stringify({ ...rules, enabled: false }) === JSON.stringify(DEFAULT_STATUS_BILLING);
  const [rows, setRows] = useState<FeeRowState[]>(() => rules.fees.map((f) => newRow(f.service, f.fee, true)));

  const change = (next: FeeRowState[]) => {
    setRows(next);
    const bad = next.some((r) => feeProblem(r, next));
    draft.put('fees', bad ? null : { fees: next.filter((r) => r.service.trim()).map((r) => ({ service: r.service.trim(), fee: r.fee.trim() })) });
  };
  const updateRow = (key: number, patch: Partial<FeeRowState>) => change(rows.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  const addRow = () => {
    if (rows.length < FEE_RULES_MAX) change([...rows, newRow()]);
  };

  return (
    <SettingsCard id="cancel-fees" title="Cancellation fee services" help={SETTINGS_HELP.cancellationFees}>
        {rows.length === 0 ? (
          <p className="text-sm text-muted-foreground">No cancellation fee services set yet.</p>
        ) : (
          <div className="@container space-y-2.5">
            <div className="grid grid-cols-[1fr_auto_1fr_auto] items-center gap-x-2 text-xs text-muted-foreground @max-lg:hidden">
              <span>Service starts with</span>
              <span className="w-4" aria-hidden="true" />
              <span>Cancellation fee service</span>
              <span className="w-9" aria-hidden="true" />
            </div>
            {rows.map((row) => {
              const problem = row.left ? feeProblem(row, rows) : null;
              return (
              <div
                key={row.key}
                className="space-y-1"
                onBlur={(e) => {
                  if (!row.left && !e.currentTarget.contains(e.relatedTarget)) setRows((all) => all.map((r) => (r.key === row.key ? { ...r, left: true } : r)));
                }}
              >
                <div className="grid grid-cols-[1fr_auto_1fr_auto] items-center gap-2 @max-lg:grid-cols-[1fr_auto]">
                  <Input
                    value={row.service}
                    maxLength={FEE_NAME_MAX}
                    disabled={disabled}
                    placeholder="Service name…"
                    aria-label="Service starts with"
                    aria-invalid={!!problem}
                    onChange={(e) => updateRow(row.key, { service: e.target.value })}
                  />
                  <ArrowRight className="size-4 shrink-0 text-muted-foreground @max-lg:hidden" aria-hidden="true" />
                  <Input
                    value={row.fee}
                    maxLength={FEE_NAME_MAX}
                    disabled={disabled}
                    placeholder="Cancellation fee service…"
                    aria-label="Cancellation fee service"
                    aria-invalid={!!problem}
                    className="@max-lg:col-start-1"
                    onChange={(e) => updateRow(row.key, { fee: e.target.value })}
                  />
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    disabled={disabled}
                    aria-label="Remove fee rule"
                    className="text-muted-foreground hover:text-destructive @max-lg:col-start-2 @max-lg:row-span-2 @max-lg:row-start-1"
                                        onClick={() => change(rows.filter((r) => r.key !== row.key))}
                  >
                    <Trash2 className="size-4" aria-hidden="true" />
                  </Button>
                </div>
                {problem && (
                  <p className="text-xs text-destructive" role="alert">
                    {problem}
                  </p>
                )}
              </div>
              );
            })}
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-4">
          <div className="flex items-center gap-3">
            <Button type="button" variant="outline" size="sm" disabled={disabled || rows.length >= FEE_RULES_MAX} onClick={addRow}>
              <Plus className="size-4" aria-hidden="true" />
              Add rule
            </Button>
            {rows.length >= FEE_RULES_MAX && <span className="text-xs text-muted-foreground">Maximum of {FEE_RULES_MAX} rules reached.</span>}
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={disabled || isDefaultRules}
            onClick={() => draft.replace({ ...DEFAULT_STATUS_BILLING, enabled: rules.enabled })}
          >
            Restore default rules
          </Button>
        </div>
    </SettingsCard>
  );
}
