import { useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { INVOICE_GROUPS_MAX, INVOICE_LINES_MAX, normName, ROUND_MINUTES, type ClinicSettings, type InvoiceGroup, type Invoicing } from '@vitalhis/shared';
import { Button } from '@/components/ui/button';
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { Textarea } from '@/components/ui/textarea';
import { ErrorState } from '@/components/states';
import { HelpTarget } from '@/components/help/help-target';
import { NumberField } from './cancellations-cards';
import { SETTINGS_HELP as HELP } from './help';
import { ListField, Row, TextField } from './name-rules-card';

/** Settings → Configuration → Billing → Invoices: what client invoices say, and which sessions stay off them. */
export function InvoicingCards({
  settings,
  disabled,
  onSave,
}: {
  settings: { data?: ClinicSettings; isError: boolean; error: Error | null; refetch: () => unknown };
  disabled: boolean;
  onSave: (invoicing: Invoicing) => void;
}) {
  if (settings.isError)
    return (
      <div className="max-w-2xl">
        <ErrorState message={settings.error?.message ?? 'Couldn’t load settings.'} onRetry={() => void settings.refetch()} />
      </div>
    );
  const v = settings.data?.invoicing;
  if (!v) return <Skeleton className="h-96 w-full max-w-2xl" />;
  const save = (next: Partial<Invoicing>) => onSave({ ...v, ...next });
  return (
    <div className="space-y-6">
      <Card className="max-w-2xl">
        <CardHeader>
          <CardTitle>
            <HelpTarget help={HELP.invoiceBasics}>Every invoice</HelpTarget>
          </CardTitle>
          <CardDescription>Used when a draft is made. Invoices already made keep what they say.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-5">
          <Row wide id="invoice-title" label="Title" help={HELP.invoiceTitle} description="{group} becomes ABA, OT… and {date} the week’s Monday.">
            <TextField id="invoice-title" value={v.title} maxLength={200} disabled={disabled} onSave={(title) => save({ title })} />
          </Row>
          <Row wide id="invoice-fee-title" label="Title for late cancellation fees" help={HELP.invoiceFeeTitle} description="{date} becomes the week’s Monday.">
            <TextField id="invoice-fee-title" value={v.feeTitle} maxLength={200} disabled={disabled} onSave={(feeTitle) => save({ feeTitle })} />
          </Row>
          <Row id="invoice-due" label="Days until it’s due" help={HELP.invoiceDueDays} description="0 means due the same day.">
            <NumberField id="invoice-due" value={v.dueDays} min={0} max={90} disabled={disabled} onSave={(dueDays) => save({ dueDays })} />
          </Row>
          <Row id="invoice-round" label="Round time to" help={HELP.invoiceRounding} description="To the nearest step, on the invoice only.">
            <Select value={String(v.roundMinutes)} disabled={disabled} onValueChange={(m) => save({ roundMinutes: Number(m) as Invoicing['roundMinutes'] })}>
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
        </CardContent>
      </Card>

      <Card className="max-w-2xl">
        <CardHeader>
          <CardTitle>
            <HelpTarget help={HELP.invoiceSkip}>Never on an invoice</HelpTarget>
          </CardTitle>
          <CardDescription>One name on each line, exactly as in Clockify.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-5">
          <Row wide id="invoice-skip-tags" label="Sessions with one of these tags" help={HELP.invoiceSkip} description="Left off even when the session is marked billable.">
            <ListField lines id="invoice-skip-tags" value={v.skipTags} disabled={disabled} onSave={(skipTags) => save({ skipTags })} />
          </Row>
          <Row wide id="invoice-skip-services" label="These services" help={HELP.invoiceSkip} description="Left off for every client.">
            <ListField lines id="invoice-skip-services" value={v.skipServices} disabled={disabled} onSave={(skipServices) => save({ skipServices })} />
          </Row>
        </CardContent>
      </Card>

      <GroupsCard key={JSON.stringify(v.groups)} groups={v.groups} disabled={disabled} onSave={(groups) => save({ groups })} />
    </div>
  );
}

/** The invoice groups are edited together, then saved with one button: half a service isn't valid. */
function GroupsCard({ groups, disabled, onSave }: { groups: InvoiceGroup[]; disabled: boolean; onSave: (g: InvoiceGroup[]) => void }) {
  const [draft, setDraft] = useState(groups);
  const change = (i: number, next: Partial<InvoiceGroup>) => setDraft(draft.map((g, n) => (n === i ? { ...g, ...next } : g)));
  const dirty = JSON.stringify(draft) !== JSON.stringify(groups);
  const services = draft.flatMap((g) => g.services.map((s) => normName(s.service)));
  const names = draft.map((g) => normName(g.name));
  const problem = draft.some((g) => !g.name.trim())
    ? 'Every group needs a name.'
    : new Set(names).size !== names.length
      ? 'Two groups have the same name.'
      : draft.some((g) => g.services.some((s) => !normName(s.service) || !normName(s.label)))
        ? 'Every service needs both names. Remove lines you don’t need.'
        : new Set(services).size !== services.length
          ? 'A service is listed twice. Each one goes on one invoice only.'
          : null;
  return (
    <Card className="max-w-2xl">
      <CardHeader>
        <CardTitle>
          <HelpTarget help={HELP.invoiceGroups}>Invoice groups</HelpTarget>
        </CardTitle>
        <CardDescription>A client gets one invoice per group and week. A service in no group can’t be invoiced.</CardDescription>
        <CardAction>
          <Button size="sm" disabled={!dirty || !!problem || disabled} onClick={() => onSave(draft.map((g) => ({ name: g.name.trim(), description: g.description.trim(), services: g.services.map((s) => ({ service: s.service.trim(), label: s.label.trim() })) })))}>
            Save groups
          </Button>
        </CardAction>
      </CardHeader>
      <CardContent className="space-y-6">
        {problem && (
          <p role="alert" className="text-sm text-destructive">
            {problem}
          </p>
        )}
        {draft.map((g, i) => (
          <section key={i} className="space-y-3 rounded-md border p-3" aria-label={g.name || 'New group'}>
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
            <div className="space-y-2">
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
        <Button variant="outline" size="sm" disabled={disabled || draft.length >= INVOICE_GROUPS_MAX} onClick={() => setDraft([...draft, { name: '', description: '', services: [] }])}>
          <Plus /> Add group
        </Button>
      </CardContent>
    </Card>
  );
}
