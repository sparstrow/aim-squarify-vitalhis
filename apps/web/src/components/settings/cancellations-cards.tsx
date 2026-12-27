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
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { Switch } from '@/components/ui/switch';
import { ErrorState } from '@/components/states';
import { HelpTarget } from '@/components/help/help-target';
import { SETTINGS_HELP } from './help';
import { ListField, Row, TextField } from './name-rules-card';

const FREE_COVERS_LABELS: Record<(typeof FREE_COVERS)[number], string> = {
  day: 'The whole day',
  session: 'One session',
};

let rowKeySeq = 1;

interface FeeRowState {
  key: number;
  savedIndex: number | null;
  service: string;
  fee: string;
  error: string | null;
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
  onSave: (statusBilling: StatusBilling) => void;
}) {
  if (settings.isError) {
    return (
      <div className="max-w-2xl">
        <ErrorState message={settings.error?.message ?? 'Couldn’t load settings.'} onRetry={() => void settings.refetch()} />
      </div>
    );
  }
  const rules = settings.data?.statusBilling;
  if (!rules) {
    return (
      <div className="max-w-2xl space-y-6">
        <Skeleton className="h-32 w-full" />
        <Skeleton className="h-48 w-full" />
        <Skeleton className="h-56 w-full" />
        <Skeleton className="h-64 w-full" />
      </div>
    );
  }

  const isDefaultRules = JSON.stringify({ ...rules, enabled: false }) === JSON.stringify(DEFAULT_STATUS_BILLING);

  return (
    <div className="space-y-6">
      <Card className="max-w-2xl">
        <CardHeader>
          <CardTitle>
            <HelpTarget help={SETTINGS_HELP.cancellations}>Cancellation policy</HelpTarget>
          </CardTitle>
          <CardDescription>
            Automatically update billing and the service when a session’s status changes in VitalHIS. Changes made directly in Clockify never trigger it.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="flex items-start justify-between gap-4">
            <div className="min-w-0 space-y-0.5">
              <HelpTarget help={SETTINGS_HELP.statusBillingEnabled}>
                <Label htmlFor="setting-status-billing-enabled">Set billing from the session status</Label>
              </HelpTarget>
              <p className="text-sm text-muted-foreground">
                When turned on, changing a status in the edit or bulk-edit form applies the rules below. Booking a new session never applies it.
              </p>
            </div>
            <Switch
              id="setting-status-billing-enabled"
              checked={rules.enabled}
              disabled={disabled}
              onCheckedChange={(enabled) => onSave({ ...rules, enabled })}
            />
          </div>
          {!rules.enabled && (
            <p className="rounded-md bg-muted/60 px-3 py-2 text-xs text-muted-foreground">
              This policy is off right now. You can edit and save the rules below, and they won’t be applied until you turn this on.
            </p>
          )}
        </CardContent>
      </Card>

      <Card className="max-w-2xl">
        <CardHeader>
          <CardTitle>
            <HelpTarget help={SETTINGS_HELP.cancellationStatuses}>What each status does</HelpTarget>
          </CardTitle>
          <CardDescription>Matches the start of a Clockify Session Status name (capitals and punctuation don’t matter).</CardDescription>
        </CardHeader>
        <CardContent className="space-y-5">
          <Row
            id="cancel-not-billed"
            label="Not billed: statuses starting with"
            help={SETTINGS_HELP.notBilledStatuses}
            description="Marked non-billable; the service stays unchanged. One per line."
            wide
          >
            <ListField
              lines
              id="cancel-not-billed"
              value={rules.notBilled}
              disabled={disabled}
              onSave={(notBilled) => onSave({ ...rules, notBilled })}
            />
          </Row>
          <Row
            id="cancel-late-fee"
            label="Late cancellation: statuses starting with"
            help={SETTINGS_HELP.lateFeeStatuses}
            description="Free if the client has one left this month; otherwise billed with the cancellation fee. One per line."
            wide
          >
            <ListField
              lines
              id="cancel-late-fee"
              value={rules.lateFee}
              disabled={disabled}
              onSave={(lateFee) => onSave({ ...rules, lateFee })}
            />
          </Row>
        </CardContent>
      </Card>

      <Card className="max-w-2xl">
        <CardHeader>
          <CardTitle>
            <HelpTarget help={SETTINGS_HELP.freeCancellations}>Free cancellations</HelpTarget>
          </CardTitle>
          <CardDescription>Monthly allowance per client in the clinic’s time zone, and the status saved when a late cancellation is free.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-5">
          <Row
            id="cancel-free-per-month"
            label="Free cancellations per month"
            help={SETTINGS_HELP.freePerMonth}
            description="How many free late cancellations a client gets each calendar month (0–31)."
          >
            <NumberField
              id="cancel-free-per-month"
              value={rules.freePerMonth}
              min={0}
              max={31}
              disabled={disabled}
              onSave={(freePerMonth) => onSave({ ...rules, freePerMonth })}
            />
          </Row>
          <Row
            id="cancel-free-covers"
            label="One free cancellation covers"
            help={SETTINGS_HELP.freeCovers}
            helpCurrent={rules.freeCovers}
            description="Whether one free cancellation covers all late cancellations that day or only one session."
          >
            <Select
              value={rules.freeCovers}
              disabled={disabled}
              onValueChange={(v) => onSave({ ...rules, freeCovers: v as StatusBilling['freeCovers'] })}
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
            id="cancel-free-status"
            label="Free cancellation status"
            help={SETTINGS_HELP.freeStatus}
            description="Exact Clockify Session Status name saved when a late cancellation is free."
          >
            <TextField
              id="cancel-free-status"
              value={rules.freeStatus}
              disabled={disabled}
              maxLength={NAME_RULE_WORD_MAX}
              onSave={(freeStatus) => onSave({ ...rules, freeStatus })}
            />
          </Row>
        </CardContent>
      </Card>

      <Card className="max-w-2xl">
        <CardHeader>
          <CardTitle>
            <HelpTarget help={SETTINGS_HELP.clientCancellations}>Client cancellations</HelpTarget>
          </CardTitle>
          <CardDescription>Used when a service is paused or ended and its booked sessions are cancelled for the client.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-5">
          <Row
            id="cancel-notice-hours"
            label="Notice needed (hours)"
            help={SETTINGS_HELP.noticeHours}
            description="A cancellation made this many hours or more before the session has enough notice (1–168)."
          >
            <NumberField
              id="cancel-notice-hours"
              value={rules.noticeHours}
              min={1}
              max={168}
              disabled={disabled}
              onSave={(noticeHours) => onSave({ ...rules, noticeHours })}
            />
          </Row>
          <Row
            id="cancel-client-status"
            label="Status with enough notice"
            help={SETTINGS_HELP.clientCancelStatus}
            description="Exact Clockify Session Status name saved when the client gives enough notice."
          >
            <TextField
              id="cancel-client-status"
              value={rules.clientCancelStatus}
              disabled={disabled}
              maxLength={NAME_RULE_WORD_MAX}
              onSave={(clientCancelStatus) => onSave({ ...rules, clientCancelStatus })}
            />
          </Row>
          <Row
            id="cancel-client-late-status"
            label="Status with short notice"
            help={SETTINGS_HELP.clientLateStatus}
            description="Exact Clockify Session Status name saved when they don’t. The late-cancellation rules above then decide free or fee."
          >
            <TextField
              id="cancel-client-late-status"
              value={rules.clientLateStatus}
              disabled={disabled}
              maxLength={NAME_RULE_WORD_MAX}
              onSave={(clientLateStatus) => onSave({ ...rules, clientLateStatus })}
            />
          </Row>
        </CardContent>
      </Card>

      <Card className="max-w-2xl">
        <CardHeader>
          <CardTitle>
            <HelpTarget help={SETTINGS_HELP.latePercent}>Late cancellation charge</HelpTarget>
          </CardTitle>
          <CardDescription>Used in the amounts VitalHIS works out itself (Amounts check), also while the policy above is off. Clockify isn’t changed.</CardDescription>
        </CardHeader>
        <CardContent>
          <Row
            id="cancel-late-percent"
            label="Percentage of the normal price"
            help={SETTINGS_HELP.latePercent}
            description="What a client pays for a late cancellation that isn’t free (0–100)."
          >
            <NumberField
              id="cancel-late-percent"
              value={rules.latePercent}
              min={0}
              max={100}
              disabled={disabled}
              onSave={(latePercent) => onSave({ ...rules, latePercent })}
            />
          </Row>
        </CardContent>
      </Card>

      <FeeRulesCard rules={rules} disabled={disabled} isDefaultRules={isDefaultRules} onSave={onSave} />
    </div>
  );
}

export function NumberField({
  id,
  value,
  min,
  max,
  disabled,
  onSave,
}: {
  id: string;
  value: number;
  min: number;
  max: number;
  disabled: boolean;
  onSave: (n: number) => void;
}) {
  const [text, setText] = useState(String(value));
  const [shown, setShown] = useState(value);
  if (value !== shown) {
    setShown(value);
    setText(String(value));
  }
  const n = Number(text);
  const valid = text.trim() !== '' && Number.isInteger(n) && n >= min && n <= max;
  const commit = () => {
    if (disabled) return;
    if (!valid) setText(String(value));
    else if (n !== value) onSave(n);
  };
  return (
    <Input
      id={id}
      type="number"
      min={min}
      max={max}
      className="w-24 @max-md:w-full"
      value={text}
      disabled={disabled}
      aria-invalid={!valid}
      onChange={(e) => setText(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => e.key === 'Enter' && commit()}
    />
  );
}

function FeeRulesCard({
  rules,
  disabled,
  isDefaultRules,
  onSave,
}: {
  rules: StatusBilling;
  disabled: boolean;
  isDefaultRules: boolean;
  onSave: (statusBilling: StatusBilling) => void;
}) {
  const feesKey = JSON.stringify(rules.fees);
  const [shownFees, setShownFees] = useState(feesKey);
  const [rows, setRows] = useState<FeeRowState[]>(() =>
    rules.fees.map((f, i) => ({ key: rowKeySeq++, savedIndex: i, service: f.service, fee: f.fee, error: null })),
  );

  if (feesKey !== shownFees) {
    setShownFees(feesKey);
    // Rebuild saved rows from the server and keep only unsaved draft rows not yet in rules.fees.
    setRows((prev) => [
      ...rules.fees.map((f, i) => ({ key: rowKeySeq++, savedIndex: i, service: f.service, fee: f.fee, error: null })),
      ...prev.filter(
        (r) =>
          r.savedIndex === null &&
          !rules.fees.some((f) => normName(f.service) === normName(r.service) && f.fee === r.fee.trim()),
      ),
    ]);
  }

  const updateRow = (key: number, patch: Partial<FeeRowState>) => {
    setRows((prev) => prev.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  };

  const commitRow = (key: number) => {
    if (disabled) return;
    const row = rows.find((r) => r.key === key);
    if (!row) return;
    const service = row.service.trim();
    const fee = row.fee.trim();

    if (!service && !fee) {
      if (row.savedIndex === null) {
        if (row.error) updateRow(key, { error: null });
      } else {
        updateRow(key, { error: 'Fill in both the service and its fee service, or remove the row.' });
      }
      return;
    }

    if (!service || !fee) {
      updateRow(key, { error: 'Fill in both the service and its fee service.' });
      return;
    }

    if (normName(service) === '' || normName(fee) === '') {
      updateRow(key, { error: 'Use letters or numbers.' });
      return;
    }

    if (service.length > FEE_NAME_MAX || fee.length > FEE_NAME_MAX) {
      updateRow(key, { error: `Must be ${FEE_NAME_MAX} characters or fewer.` });
      return;
    }

    const normService = normName(service);
    const duplicateInRows = rows.some((other) => other.key !== key && normName(other.service) === normService);
    const duplicateInSaved = rules.fees.some((f, i) => i !== row.savedIndex && normName(f.service) === normService);
    if (duplicateInRows || duplicateInSaved) {
      updateRow(key, { error: 'That service already has a cancellation fee rule.' });
      return;
    }

    if (row.savedIndex !== null) {
      const saved = rules.fees[row.savedIndex];
      if (saved && saved.service === service && saved.fee === fee) {
        updateRow(key, { service, fee, error: null });
        return;
      }
      const nextFees = rules.fees.map((f, i) => (i === row.savedIndex ? { service, fee } : f));
      updateRow(key, { service, fee, error: null });
      onSave({ ...rules, fees: nextFees });
      return;
    }

    if (rules.fees.length >= FEE_RULES_MAX) {
      updateRow(key, { error: `You can have at most ${FEE_RULES_MAX} fee rules.` });
      return;
    }
    const nextFees = [...rules.fees, { service, fee }];
    updateRow(key, { service, fee, error: null });
    onSave({ ...rules, fees: nextFees });
  };

  const removeRow = (row: FeeRowState) => {
    if (row.savedIndex === null) {
      setRows((prev) => prev.filter((r) => r.key !== row.key));
      return;
    }
    const nextFees = rules.fees.filter((_, i) => i !== row.savedIndex);
    onSave({ ...rules, fees: nextFees });
  };

  const addRow = () => {
    if (rows.length >= FEE_RULES_MAX) return;
    setRows((prev) => [...prev, { key: rowKeySeq++, savedIndex: null, service: '', fee: '', error: null }]);
  };

  return (
    <Card className="max-w-2xl">
      <CardHeader>
        <CardTitle>
          <HelpTarget help={SETTINGS_HELP.cancellationFees}>Cancellation fee services</HelpTarget>
        </CardTitle>
        <CardDescription>
          Which cancellation fee service replaces each service when a late cancellation is billed. Matches the start of the service name (longest match wins).
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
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
            {rows.map((row) => (
              <div
                key={row.key}
                className="space-y-1"
                onBlur={(e) => {
                  if (!e.currentTarget.contains(e.relatedTarget)) commitRow(row.key);
                }}
              >
                <div className="grid grid-cols-[1fr_auto_1fr_auto] items-center gap-2 @max-lg:grid-cols-[1fr_auto]">
                  <Input
                    value={row.service}
                    maxLength={FEE_NAME_MAX}
                    disabled={disabled}
                    placeholder="Service name…"
                    aria-label="Service starts with"
                    aria-invalid={!!row.error}
                    onChange={(e) => updateRow(row.key, { service: e.target.value, error: null })}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        commitRow(row.key);
                      }
                    }}
                  />
                  <ArrowRight className="size-4 shrink-0 text-muted-foreground @max-lg:hidden" aria-hidden="true" />
                  <Input
                    value={row.fee}
                    maxLength={FEE_NAME_MAX}
                    disabled={disabled}
                    placeholder="Cancellation fee service…"
                    aria-label="Cancellation fee service"
                    aria-invalid={!!row.error}
                    className="@max-lg:col-start-1"
                    onChange={(e) => updateRow(row.key, { fee: e.target.value, error: null })}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        commitRow(row.key);
                      }
                    }}
                  />
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    disabled={disabled}
                    aria-label="Remove fee rule"
                    className="text-muted-foreground hover:text-destructive @max-lg:col-start-2 @max-lg:row-span-2 @max-lg:row-start-1"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => removeRow(row)}
                  >
                    <Trash2 className="size-4" aria-hidden="true" />
                  </Button>
                </div>
                {row.error && (
                  <p className="text-xs text-destructive" role="alert">
                    {row.error}
                  </p>
                )}
              </div>
            ))}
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
            onClick={() => {
              setRows((prev) => prev.filter((r) => r.savedIndex !== null));
              onSave({ ...DEFAULT_STATUS_BILLING, enabled: rules.enabled });
            }}
          >
            Restore default rules
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}
