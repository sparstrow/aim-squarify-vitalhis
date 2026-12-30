import { useState } from 'react';
import { Loader2, Plus, Trash2 } from 'lucide-react';
import {
  DEFAULT_SUPERVISION_HOURS,
  SUPERVISION_BANDS_MAX,
  SUPERVISION_LIMITS,
  SUPERVISION_LIMIT_LABELS,
  supervisionHoursSchema,
  type SupervisionHours,
  type SupervisionLimit,
} from '@vitalhis/shared';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { HelpTarget } from '@/components/help/help-target';
import { SETTINGS_HELP } from './help';

let rowKey = 1;
const toRows = (r: SupervisionHours) => r.bands.map((b) => ({ key: rowKey++, limit: b.limit, week: String(b.weekHours), month: String(b.monthHours) }));
const COLS = 'grid grid-cols-[7rem_1fr_1fr_2.25rem] items-center gap-2 @max-sm:grid-cols-[5.5rem_1fr_1fr_2.25rem]';

/**
 * Settings → Scheduling: how many hours of supervision a month each weekly goal calls for. The rows only
 * make sense together, so they're saved together.
 */
export function SupervisionCard({ value, saving, onSave }: { value: SupervisionHours; saving: boolean; onSave: (v: SupervisionHours) => void }) {
  const saved = JSON.stringify(value);
  const [shown, setShown] = useState(saved);
  const [rows, setRows] = useState(() => toRows(value));
  const [above, setAbove] = useState(String(value.above));
  const reset = (v: SupervisionHours) => {
    setRows(toRows(v));
    setAbove(String(v.above));
  };
  if (saved !== shown) {
    setShown(saved);
    reset(value);
  }
  const num = (text: string) => (text.trim() === '' ? NaN : Number(text));
  const next = { bands: rows.map((r) => ({ limit: r.limit, weekHours: num(r.week), monthHours: num(r.month) })), above: num(above) };
  const check = supervisionHoursSchema.safeParse(next);
  const changed = JSON.stringify(next) !== saved;
  const bad = (index: number, field: 'weekHours' | 'monthHours') => !check.success && check.error.issues.some((i) => i.path[1] === index && i.path[2] === field);
  const order = !check.success && check.error.issues.some((i) => i.path.length === 1 && i.path[0] === 'bands');
  const set = (key: number, patch: Partial<(typeof rows)[number]>) => setRows((all) => all.map((r) => (r.key === key ? { ...r, ...patch } : r)));

  return (
    <Card className="max-w-2xl">
      <CardHeader>
        <CardTitle>
          <HelpTarget help={SETTINGS_HELP.supervisionHours}>Supervision hours</HelpTarget>
        </CardTitle>
        <CardDescription>How much supervision a client needs each month, from their weekly goal. The first row that fits counts.</CardDescription>
      </CardHeader>
      <CardContent className="@container space-y-3">
        <div className={`${COLS} text-xs text-muted-foreground`}>
          <span />
          <span>Goal, hours a week</span>
          <span>Supervision, hours a month</span>
          <span />
        </div>
        {rows.map((r, i) => (
          <div key={r.key} className={COLS}>
            <Select value={r.limit} disabled={saving} onValueChange={(v) => set(r.key, { limit: v as SupervisionLimit })}>
              <SelectTrigger className="w-full" aria-label={`Row ${i + 1}: under or up to`}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {SUPERVISION_LIMITS.map((l) => (
                  <SelectItem key={l} value={l}>
                    {SUPERVISION_LIMIT_LABELS[l]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Input type="number" min={0.25} step={0.25} value={r.week} disabled={saving} aria-label={`Row ${i + 1}: goal, hours a week`} aria-invalid={bad(i, 'weekHours')} onChange={(e) => set(r.key, { week: e.target.value })} />
            <Input type="number" min={0} step={0.25} value={r.month} disabled={saving} aria-label={`Row ${i + 1}: supervision, hours a month`} aria-invalid={bad(i, 'monthHours')} onChange={(e) => set(r.key, { month: e.target.value })} />
            <Button type="button" variant="ghost" size="icon" disabled={saving} aria-label={`Remove row ${i + 1}`} className="text-muted-foreground hover:text-destructive" onClick={() => setRows((all) => all.filter((x) => x.key !== r.key))}>
              <Trash2 className="size-4" aria-hidden="true" />
            </Button>
          </div>
        ))}
        <div className={COLS}>
          <span className="col-span-2 px-3 text-sm">{rows.length ? 'More than that' : 'Any goal'}</span>
          <Input type="number" min={0} step={0.25} value={above} disabled={saving} aria-label="More than every row: supervision, hours a month" aria-invalid={!check.success && check.error.issues.some((i) => i.path[0] === 'above')} onChange={(e) => setAbove(e.target.value)} />
          <span />
        </div>
        {changed && !check.success && (
          <p className="text-xs text-destructive" role="alert">
            {order ? 'Each row needs more weekly hours than the one above it.' : 'Fill in every row with quarter hours, like 2 or 2.25.'}
          </p>
        )}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-4">
          <Button type="button" variant="outline" size="sm" disabled={saving || rows.length >= SUPERVISION_BANDS_MAX} onClick={() => setRows((all) => [...all, { key: rowKey++, limit: 'up_to', week: '', month: '' }])}>
            <Plus className="size-4" aria-hidden="true" />
            Add row
          </Button>
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="outline" size="sm" disabled={saving || JSON.stringify(next) === JSON.stringify(DEFAULT_SUPERVISION_HOURS)} onClick={() => reset(DEFAULT_SUPERVISION_HOURS)}>
              Use the default hours
            </Button>
            <Button type="button" size="sm" disabled={saving || !changed || !check.success} onClick={() => check.success && onSave(check.data)}>
              {saving && <Loader2 className="animate-spin" aria-hidden="true" />}
              Save
            </Button>
          </div>
        </div>
      </CardContent>
    </Card>
  );
}
