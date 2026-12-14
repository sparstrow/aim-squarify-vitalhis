import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { AlertCircle, Columns3, Download, Loader2, ShieldAlert } from 'lucide-react';
import { toast } from 'sonner';
import { EXPORT_MAX_ROWS, type ExportScope } from '@vitalhis/shared';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { saveBlob } from '@/lib/api';
import { useSession } from '@/lib/session';
import { cn } from '@/lib/utils';

export interface ExportScopeOption {
  id: ExportScope;
  label: string;
  count: number;
  /** The server may include more rows than `count` (a capped list): no number is shown. */
  unknownCount?: boolean;
}

export interface ExportColumnPreview {
  key: string;
  label: string;
}

export interface ExportDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Dialog heading, e.g. "Export clients" or "Export staff". */
  title: string;
  /** False for tables with no patient data (services, rooms, roles): drops the PHI wording. */
  phi?: boolean;
  /** Optional subtitle describing the current view/tab, e.g. "Active clients". */
  subtitle?: string;
  /** Singular and plural labels for the success toast, e.g. ['client', 'clients']. */
  noun: [singular: string, plural: string];
  /** Available scopes in display order. Selected is disabled when count is 0 and preselected when count > 0. */
  scopes: ExportScopeOption[];
  /** Visible columns in current on-screen order (including pinned order). */
  columns: ExportColumnPreview[];
  /** File name prefix before `-YYYY-MM-DD.xlsx`, e.g. "clients" or "staff". */
  filenamePrefix: string;
  /** Runs the export request for the chosen scope and returns the .xlsx Blob. */
  onExport: (scope: ExportScope) => Promise<Blob>;
}

function defaultScopeFor(scopes: ExportScopeOption[]): ExportScope {
  const selected = scopes.find((s) => s.id === 'selected');
  if (selected && selected.count > 0) return 'selected';
  const all = scopes.find((s) => s.id === 'all');
  if (all) return 'all';
  return scopes[0]?.id ?? 'all';
}

function localYmd(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/**
 * Reusable Excel (.xlsx) export dialog for the app's tables.
 * Shows a PHI & audit-log notice, lets the user pick a row scope, previews the exact columns in
 * on-screen order, and handles loading, error-with-retry, nothing-to-export, and success states.
 */
export function ExportDialog({
  open,
  onOpenChange,
  title,
  subtitle,
  noun,
  scopes,
  columns,
  filenamePrefix,
  onExport,
  phi = true,
}: ExportDialogProps) {
  const session = useSession();
  const userName = session.data?.user.name;
  const radioName = useId();

  const [scope, setScope] = useState<ExportScope>(() => defaultScopeFor(scopes));
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submittingRef = useRef(false);
  const prevOpenRef = useRef(false);

  // Reset scope and clear stale errors each time the dialog opens.
  useEffect(() => {
    if (open && !prevOpenRef.current) {
      setScope(defaultScopeFor(scopes));
      setError(null);
    }
    prevOpenRef.current = open;
  }, [open, scopes]);

  const matchedScope = scopes.find((s) => s.id === scope);
  const activeScope =
    matchedScope && !(matchedScope.id === 'selected' && matchedScope.count === 0)
      ? matchedScope
      : (scopes.find((s) => s.id === defaultScopeFor(scopes)) ?? scopes[0]);

  const rowCount = activeScope?.count ?? 0;
  const exportLabel = activeScope?.unknownCount ? 'Export' : `Export ${rowCount.toLocaleString()} ${rowCount === 1 ? 'row' : 'rows'}`;

  const disabledReason =
    columns.length === 0
      ? 'No columns are visible. Show at least one column in Display to export.'
      : !activeScope || rowCount === 0
        ? 'There are no rows in this view to export.'
        : rowCount > EXPORT_MAX_ROWS
          ? `Exports are limited to ${EXPORT_MAX_ROWS.toLocaleString()} rows. Narrow your filters to export fewer rows.`
          : null;

  const canSubmit = !pending && disabledReason === null;

  const runExport = async () => {
    if (!activeScope || !canSubmit || submittingRef.current) return;
    submittingRef.current = true;
    setPending(true);
    setError(null);
    try {
      const blob = await onExport(activeScope.id);
      const filename = `${filenamePrefix}-${localYmd()}.xlsx`;
      saveBlob(blob, filename);
      onOpenChange(false);
      const what = activeScope.unknownCount ? noun[1] : `${rowCount.toLocaleString()} ${rowCount === 1 ? noun[0] : noun[1]}`;
      toast.success(`Exported ${what} to ${filename}`);
    } catch (err) {
      setError(err instanceof Error && err.message ? err.message : 'Something went wrong. Please try again.');
    } finally {
      submittingRef.current = false;
      setPending(false);
    }
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    void runExport();
  };

  return (
    <Dialog open={open} onOpenChange={(next) => !next && !pending && onOpenChange(false)}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader className="text-left">
          <div className="flex items-center gap-3 pr-6">
            <div className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
              <Download className="size-4" aria-hidden="true" />
            </div>
            <div className="min-w-0 space-y-0.5">
              <DialogTitle className="text-base">{title}</DialogTitle>
              <DialogDescription className="text-xs">
                {subtitle ? `${subtitle} · Excel (.xlsx)` : 'Excel (.xlsx)'}
              </DialogDescription>
            </div>
          </div>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="flex items-start gap-2.5 rounded-lg border border-warning/30 bg-warning/10 px-3 py-2.5 text-xs leading-relaxed text-muted-foreground">
            <ShieldAlert className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden="true" />
            <p>
              {phi && (
                <>
                  Exports contain <strong className="font-medium text-foreground">protected health information</strong>.{' '}
                </>
              )}
              This download is recorded in the audit log against{' '}
              <strong className="font-medium text-foreground">{userName ?? 'your account'}</strong>. Export only what is
              needed and keep the file safe.
            </p>
          </div>

          <fieldset className="space-y-2" disabled={pending}>
            <legend className="text-[11px] font-semibold tracking-wider text-muted-foreground uppercase">Scope</legend>
            <div className="space-y-1.5">
              {scopes.map((s) => {
                const isDisabled = pending || (s.id === 'selected' && s.count === 0);
                const checked = activeScope?.id === s.id;
                return (
                  <label
                    key={s.id}
                    className={cn(
                      'flex items-center gap-3 rounded-md border px-3 py-2.5 text-sm transition-[background-color,border-color] duration-(--dur-fast) ease-(--ease-standard)',
                      'has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring has-[:focus-visible]:ring-offset-1 has-[:focus-visible]:ring-offset-background',
                      checked ? 'border-primary bg-primary/10' : 'border-border bg-transparent hover:bg-accent/50',
                      isDisabled ? 'cursor-not-allowed opacity-50 hover:bg-transparent' : 'cursor-pointer',
                    )}
                  >
                    <input
                      type="radio"
                      name={radioName}
                      value={s.id}
                      checked={checked}
                      disabled={isDisabled}
                      onChange={() => {
                        setScope(s.id);
                        setError(null);
                      }}
                      className="sr-only"
                    />
                    <span
                      aria-hidden="true"
                      className={cn(
                        'flex size-4 shrink-0 items-center justify-center rounded-full border-2 transition-colors duration-(--dur-fast) ease-(--ease-standard)',
                        checked ? 'border-primary' : 'border-muted-foreground/50',
                      )}
                    >
                      {checked && <span className="size-2 rounded-full bg-primary" />}
                    </span>
                    <span className="min-w-0 flex-1 font-medium text-foreground">{s.label}</span>
                    <span
                      className={cn('text-xs font-semibold tabular-nums', checked ? 'text-primary' : 'text-muted-foreground')}
                    >
                      {s.unknownCount ? '' : s.count.toLocaleString()}
                    </span>
                  </label>
                );
              })}
            </div>
          </fieldset>

          <div className="flex items-start gap-2 rounded-md border bg-muted/40 px-3 py-2 text-xs leading-relaxed text-muted-foreground">
            <Columns3 className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
            <p>
              {columns.length === 0 ? (
                'No columns visible.'
              ) : (
                <>
                  {columns.length} {columns.length === 1 ? 'column' : 'columns'} in current order:{' '}
                  <span className="text-foreground">{columns.map((c) => c.label).join(', ')}</span>
                </>
              )}
            </p>
          </div>

          {disabledReason && (
            <p role="status" className="text-xs text-muted-foreground">
              {disabledReason}
            </p>
          )}

          {error && (
            <Alert variant="destructive">
              <AlertCircle aria-hidden="true" />
              <AlertDescription className="flex flex-wrap items-center justify-between gap-2">
                <span>{error}</span>
                <Button
                  type="button"
                  variant="outline"
                  size="xs"
                  onClick={() => void runExport()}
                  disabled={!canSubmit}
                >
                  Try again
                </Button>
              </AlertDescription>
            </Alert>
          )}

          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={pending}>
              Cancel
            </Button>
            <Button type="submit" disabled={!canSubmit} aria-busy={pending}>
              {pending ? (
                <>
                  <Loader2 className="size-4 animate-spin" aria-hidden="true" />
                  Exporting…
                </>
              ) : (
                <>
                  <Download className="size-4" aria-hidden="true" />
                  {exportLabel}
                </>
              )}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
