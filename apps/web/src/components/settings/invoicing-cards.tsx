import { useState } from 'react';
import { Link } from '@tanstack/react-router';
import { Plus, Trash2 } from 'lucide-react';
import { INVOICE_GROUPS_MAX, INVOICE_LINES_MAX, normName, ROUND_MINUTES, type ClinicSettings, type InvoiceGroup, type Invoicing } from '@vitalhis/shared';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { Textarea } from '@/components/ui/textarea';
import { ErrorState } from '@/components/states';
import { HelpTarget } from '@/components/help/help-target';
import { DraftButtons, ListField, NumberField, TextField, useSettingsDraft } from './draft';
import { SETTINGS_HELP as HELP } from './help';
import { Row } from './name-rules-card';
import { JumpBar, SettingsCard, SettingsColumns } from './parts';

const SECTIONS = [
  { id: 'invoice-basics', label: 'Every invoice' },
  { id: 'invoice-skip', label: 'What is billed' },
  { id: 'invoice-groups', label: 'Invoice groups' },
] as const;

/** Settings → Configuration → Billing → Invoices: what client invoices say, and which sessions stay off them. */
export function InvoicingCards({
  settings,
  disabled,
  onSave,
}: {
  settings: { data?: ClinicSettings; isError: boolean; error: Error | null; refetch: () => unknown };
  disabled: boolean;
  onSave: (invoicing: Invoicing, done: () => void) => void;
}) {
  if (settings.isError)
    return (
      <ErrorState message={settings.error?.message ?? 'Couldn’t load settings.'} onRetry={() => void settings.refetch()} />
    );
  if (!settings.data) return <Skeleton className="h-96 w-full" />;
  return <InvoicingForm settings={settings.data} disabled={disabled} onSave={onSave} />;
}

/** Edited as a whole and saved with Save changes. */
function InvoicingForm({ settings, disabled, onSave }: { settings: ClinicSettings; disabled: boolean; onSave: (invoicing: Invoicing, done: () => void) => void }) {
  const draft = useSettingsDraft(settings.invoicing);
  const v = draft.value;
  return (
    <>
      <JumpBar sections={SECTIONS} end={<DraftButtons draft={draft} saving={disabled} onSave={() => onSave(v, draft.clear)} />} />
      <SettingsColumns key={`fields-${draft.epoch}`}>
      <SettingsCard id="invoice-basics" title="Every invoice" help={HELP.invoiceBasics}>
          <Row wide id="invoice-title" label="Title" help={HELP.invoiceTitle}>
            <TextField id="invoice-title" value={v.title} maxLength={200} disabled={disabled} onEdit={draft.edit('title')} />
          </Row>
          <Row wide id="invoice-fee-title" label="Title for late cancellation fees" help={HELP.invoiceFeeTitle}>
            <TextField id="invoice-fee-title" value={v.feeTitle} maxLength={200} disabled={disabled} onEdit={draft.edit('feeTitle')} />
          </Row>
          <Row id="invoice-due" label="Days until it’s due" help={HELP.invoiceDueDays}>
            <NumberField id="invoice-due" value={v.dueDays} min={0} max={90} disabled={disabled} onEdit={draft.edit('dueDays')} />
          </Row>
          <Row id="invoice-round" label="Round time to" help={HELP.invoiceRounding}>
            <Select value={String(v.roundMinutes)} disabled={disabled} onValueChange={(m) => draft.edit('roundMinutes')(Number(m) as Invoicing['roundMinutes'])}>
              <SelectTrigger id="invoice-round" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {ROUND_MINUTES.map((m) => (
                  <SelectItem key={m} value={String(m)}>
                    {m} minutes
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Row>
      </SettingsCard>

      <SettingsCard id="invoice-skip" title="What is billed" help={HELP.invoiceSkip}>
          <StatusSummary settings={settings} />
          <Row wide id="invoice-skip-tags" label="Not billed without a status: these tags" help={HELP.invoiceSkipTags}>
            <ListField lines id="invoice-skip-tags" value={v.skipTags} disabled={disabled} onEdit={draft.edit('skipTags')} />
          </Row>
          <Row wide id="invoice-skip-services" label="Never billed: these services" help={HELP.invoiceSkipServices}>
            <ListField lines id="invoice-skip-services" value={v.skipServices} disabled={disabled} onEdit={draft.edit('skipServices')} />
          </Row>
      </SettingsCard>

      </SettingsColumns>
      <GroupsCard key={`groups-${draft.epoch}`} groups={v.groups} disabled={disabled} onEdit={draft.edit('groups')} />
    </>
  );
}

/** What each Session Status does to an invoice. The lists are kept on Cancellations and Clockify names. */
function StatusSummary({ settings: { statusBilling: b, nameRules: n } }: { settings: ClinicSettings }) {
  const off = [...b.notBilled, b.freeStatus, n.therapistOffStatus];
  const rows = [
    ['Billed', [n.completedStatus]],
    ['Cancellation fee', b.lateFee],
    ['Not billed', off.filter((s, i) => off.findIndex((x) => normName(x) === normName(s)) === i)],
    ['Held until confirmed', n.unconfirmedStatuses],
  ] as const;
  return (
    <div className="space-y-2 text-sm">
      <HelpTarget help={HELP.invoiceStatuses}>
        <span className="font-medium">By Session Status</span>
      </HelpTarget>
      <dl className="divide-y rounded-md border">
        {rows.map(([what, names]) => (
          <div key={what} className="grid grid-cols-[9rem_minmax(0,1fr)] gap-3 px-3 py-2">
            <dt className="text-muted-foreground">{what}</dt>
            <dd>{names.length ? names.join(', ') : 'None'}</dd>
          </div>
        ))}
      </dl>
      <p className="flex flex-wrap gap-x-4 text-xs">
        <Link to="/settings/cancellations" className="text-primary underline-offset-2 hover:underline">
          Change on Cancellations
        </Link>
        <Link to="/settings/name-rules" className="text-primary underline-offset-2 hover:underline">
          Clockify names
        </Link>
      </p>
    </div>
  );
}

/** What stops the groups from being saved, or null. */
function groupsProblem(draft: InvoiceGroup[]): string | null {
  const services = draft.flatMap((g) => g.services.map((s) => normName(s.service)));
  const names = draft.map((g) => normName(g.name));
  return draft.some((g) => !g.name.trim())
    ? 'Every group needs a name.'
    : new Set(names).size !== names.length
      ? 'Two groups have the same name.'
      : draft.some((g) => g.services.some((s) => !normName(s.service) || !normName(s.label)))
        ? 'Every service needs both names. Remove lines you don’t need.'
        : new Set(services).size !== services.length
          ? 'A service is listed twice. Each one goes on one invoice only.'
          : null;
}

/** The invoice groups. Half a service isn't valid, so they're reported only when every line is complete. */
function GroupsCard({ groups, disabled, onEdit }: { groups: InvoiceGroup[]; disabled: boolean; onEdit: (g: InvoiceGroup[] | null) => void }) {
  const [draft, setText] = useState(groups);
  const setDraft = (next: InvoiceGroup[]) => {
    setText(next);
    onEdit(groupsProblem(next) ? null : next.map((g) => ({ name: g.name.trim(), description: g.description.trim(), services: g.services.map((s) => ({ service: s.service.trim(), label: s.label.trim() })) })));
  };
  const problem = groupsProblem(draft);
  const change = (i: number, next: Partial<InvoiceGroup>) => setDraft(draft.map((g, n) => (n === i ? { ...g, ...next } : g)));
  return (
    <SettingsCard id="invoice-groups" title="Invoice groups" help={HELP.invoiceGroups}>
        {problem && (
          <p role="alert" className="text-sm text-destructive">
            {problem}
          </p>
        )}
        <div className="space-y-3">
        {draft.map((g, i) => (
          <section key={i} className="grid items-start gap-x-5 gap-y-3 rounded-md border p-3 @4xl/settings:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]" aria-label={g.name || 'New group'}>
            <div className="min-w-0 space-y-3">
            <div className="flex items-end gap-2">
              <div className="flex-1 space-y-1">
                <Label htmlFor={`group-${i}`}>Name in the title</Label>
                <Input id={`group-${i}`} value={g.name} maxLength={40} disabled={disabled} onChange={(e) => change(i, { name: e.target.value })} />
              </div>
              <Button variant="ghost" size="icon" disabled={disabled} aria-label={`Remove group ${g.name}`} onClick={() => setDraft(draft.filter((_, n) => n !== i))}>
                <Trash2 />
              </Button>
            </div>
            <div className="space-y-1">
              <HelpTarget help={HELP.invoiceDescription}>
                <Label htmlFor={`group-desc-${i}`}>Text on the invoice</Label>
              </HelpTarget>
              <Textarea id={`group-desc-${i}`} value={g.description} maxLength={1000} rows={3} disabled={disabled} className="field-sizing-content" placeholder="Supervisor’s name, title and registration number" onChange={(e) => change(i, { description: e.target.value })} />
            </div>
            </div>
            <div className="min-w-0 space-y-2">
              <div className="grid grid-cols-[1fr_1fr_2.25rem] gap-2 text-xs text-muted-foreground">
                <span>Service in Clockify</span>
                <span>Name on the invoice</span>
              </div>
              {g.services.map((s, n) => {
                const set = (next: Partial<typeof s>) => change(i, { services: g.services.map((x, m) => (m === n ? { ...x, ...next } : x)) });
                return (
                  <div key={n} className="grid grid-cols-[1fr_1fr_2.25rem] gap-2">
                    <Input aria-label="Service in Clockify" value={s.service} maxLength={120} disabled={disabled} onChange={(e) => set({ service: e.target.value })} />
                    <Input aria-label="Name on the invoice" value={s.label} maxLength={120} disabled={disabled} onChange={(e) => set({ label: e.target.value })} />
                    <Button variant="ghost" size="icon" disabled={disabled} aria-label={`Remove ${s.service || 'this line'}`} onClick={() => change(i, { services: g.services.filter((_, m) => m !== n) })}>
                      <Trash2 />
                    </Button>
                  </div>
                );
              })}
              <Button variant="outline" size="sm" disabled={disabled || g.services.length >= INVOICE_LINES_MAX} onClick={() => change(i, { services: [...g.services, { service: '', label: '' }] })}>
                <Plus /> Add service
              </Button>
            </div>
          </section>
        ))}
        </div>
        <Button variant="outline" size="sm" disabled={disabled || draft.length >= INVOICE_GROUPS_MAX} onClick={() => setDraft([...draft, { name: '', description: '', services: [] }])}>
          <Plus /> Add group
        </Button>
    </SettingsCard>
  );
}
