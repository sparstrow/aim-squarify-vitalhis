import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Bookmark, Loader2, Plus, Star, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import {
  countFilterConditions,
  flattenFilterConditions,
  isFilterGroup,
  isSimpleFilterTree,
  type TableKey,
  type TableView,
  type TableViewConfig,
  type TableViewsResponse,
} from '@vitalhis/shared';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Separator } from '@/components/ui/separator';
import { api } from '@/lib/api';
import { cn } from '@/lib/utils';
import { TIGHT } from './tool-row';

export function tableViewsQueryKey(table: TableKey) {
  return ['table-views', table] as const;
}

export function useTableViews(table: TableKey, enabled = true) {
  return useQuery({
    queryKey: tableViewsQueryKey(table),
    queryFn: () => api<TableViewsResponse>(`/table-views?table=${encodeURIComponent(table)}`),
    enabled,
  });
}

/** Build a short, readable summary of a saved view (e.g. "2 services · grouped by staff"). */
export function summarizeViewConfig(
  config: TableViewConfig,
  opts: {
    fieldLabels: Record<string, string>;
    groupByLabels: Record<string, string>;
    tabLabels?: Record<string, string>;
    defaultTab?: string;
    defaultColumnCount?: number;
    fallbackLabel?: string;
  },
): string {
  const bits: string[] = [];

  if (config.tab && config.tab !== (opts.defaultTab ?? 'all')) {
    bits.push(opts.tabLabels?.[config.tab] ?? config.tab);
  }

  if (config.filter) {
    const total = countFilterConditions(config.filter);
    if (total > 0) {
      if (isSimpleFilterTree(config.filter) && flattenFilterConditions(config.filter).every((c) => c.op === 'is')) {
        for (const item of config.filter.items) {
          if (!isFilterGroup(item) && item.values.length > 0) {
            const label = (opts.fieldLabels[item.field] ?? item.field).toLowerCase();
            const n = item.values.length;
            bits.push(`${n} ${label}${n === 1 ? '' : 's'}`);
          }
        }
      } else {
        bits.push(`${total} filter ${total === 1 ? 'condition' : 'conditions'}`);
      }
    }
  }

  if (config.groupBy && config.groupBy !== 'none') {
    const g = (opts.groupByLabels[config.groupBy] ?? config.groupBy).toLowerCase();
    bits.push(`grouped by ${g}`);
  }

  if (config.columns && opts.defaultColumnCount !== undefined) {
    const hidden = opts.defaultColumnCount - config.columns.length;
    if (hidden > 0) bits.push(`${hidden} column${hidden === 1 ? '' : 's'} hidden`);
  }

  if (config.onlyWithSessions) bits.push('only with sessions');

  return bits.length > 0 ? bits.join(' · ') : (opts.fallbackLabel ?? 'Default view');
}

/**
 * Saved views menu backed by `/api/table-views` (server-side; never localStorage).
 */
export function ViewsMenu({
  table,
  views,
  activeViewId,
  onApply,
  buildConfig,
  fieldLabels,
  groupByLabels,
  tabLabels,
  defaultTab,
  defaultColumnCount,
  fallbackLabel,
  align = 'end',
  emptyHint = 'Save your current filters, grouping, and columns for quick access later.',
  open: controlledOpen,
  onOpenChange: controlledOnOpenChange,
}: {
  table: TableKey;
  views: TableView[];
  activeViewId: string | null;
  onApply: (view: TableView) => void;
  buildConfig: () => TableViewConfig;
  fieldLabels: Record<string, string>;
  groupByLabels: Record<string, string>;
  tabLabels?: Record<string, string>;
  defaultTab?: string;
  defaultColumnCount?: number;
  fallbackLabel?: string;
  /** Which edge of the button the menu lines up with: `start` where the button is on the left. */
  align?: 'start' | 'end';
  /** Shown while nothing is saved yet: what a view keeps. */
  emptyHint?: string;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}) {
  const queryClient = useQueryClient();
  const [internalOpen, setInternalOpen] = useState(false);
  const open = controlledOpen ?? internalOpen;
  const setOpen = controlledOnOpenChange ?? setInternalOpen;

  const [drafting, setDrafting] = useState(false);
  const [name, setName] = useState('');
  const [deleteTarget, setDeleteTarget] = useState<TableView | null>(null);

  const createView = useMutation({
    mutationFn: (viewName: string) =>
      api<{ view: TableView }>('/table-views', {
        method: 'POST',
        body: { table, name: viewName, isDefault: false, config: buildConfig() },
      }),
    onSuccess: ({ view }) => {
      void queryClient.invalidateQueries({ queryKey: tableViewsQueryKey(table) });
      setName('');
      setDrafting(false);
      onApply(view);
      toast.success(`Saved view "${view.name}"`);
    },
    onError: (err) => toast.error(err.message),
  });

  const toggleDefault = useMutation({
    mutationFn: (v: TableView) =>
      api<{ view: TableView }>(`/table-views/${v.id}`, {
        method: 'PATCH',
        body: { isDefault: !v.isDefault },
      }),
    onSuccess: ({ view }) => {
      void queryClient.invalidateQueries({ queryKey: tableViewsQueryKey(table) });
      toast.success(view.isDefault ? `"${view.name}" is now your default view` : `Cleared default view`);
    },
    onError: (err) => toast.error(err.message),
  });

  const removeView = useMutation({
    mutationFn: (v: TableView) => api<void>(`/table-views/${v.id}`, { method: 'DELETE' }),
    onSuccess: (_res, v) => {
      void queryClient.invalidateQueries({ queryKey: tableViewsQueryKey(table) });
      setDeleteTarget(null);
      toast.success(`Deleted view "${v.name}"`);
    },
    onError: (err) => toast.error(err.message),
  });

  const handleSave = () => {
    const trimmed = name.trim();
    if (!trimmed || createView.isPending) return;
    createView.mutate(trimmed);
  };

  return (
    <>
      <Popover
        open={open}
        onOpenChange={(next) => {
          setOpen(next);
          if (!next) setDrafting(false);
        }}
      >
        <PopoverTrigger asChild>
          <Button variant={activeViewId ? 'secondary' : 'outline'} size="sm" className="h-8 gap-1.5" title="Saved views (V)">
            <Bookmark className={cn('size-3.5', activeViewId ? 'text-primary' : 'text-muted-foreground')} aria-hidden="true" />
            <span className={TIGHT.label}>Views</span>
          </Button>
        </PopoverTrigger>
        <PopoverContent align={align} className="w-80 p-3">
          <p className="px-1 pb-2 text-[11px] font-semibold tracking-wider text-muted-foreground uppercase">Saved views</p>

          {views.length === 0 && !drafting ? (
            <p className="px-1 py-3 text-xs text-muted-foreground">
              {emptyHint}
            </p>
          ) : (
            <div className="max-h-60 space-y-0.5 overflow-y-auto">
              {views.map((v) => {
                const active = v.id === activeViewId;
                const summary = summarizeViewConfig(v.config, {
                  fieldLabels,
                  groupByLabels,
                  tabLabels,
                  defaultTab,
                  defaultColumnCount,
                  fallbackLabel,
                });
                return (
                  <div
                    key={v.id}
                    className={cn(
                      'flex items-center gap-1 rounded-md transition-colors duration-(--dur-instant)',
                      active ? 'bg-primary/10' : 'hover:bg-accent',
                    )}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        onApply(v);
                        setOpen(false);
                      }}
                      className="flex min-w-0 flex-1 items-center gap-2 px-2 py-1.5 text-left focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                    >
                      <Bookmark
                        className={cn('size-3.5 shrink-0', active ? 'text-primary' : 'text-muted-foreground')}
                        aria-hidden="true"
                      />
                      <span className="min-w-0 flex-1">
                        <span className="flex items-center gap-1.5">
                          <span className={cn('truncate text-sm font-medium', active && 'text-primary')}>{v.name}</span>
                          {v.isDefault && (
                            <Badge variant="secondary" className="h-4 shrink-0 rounded-full bg-primary/15 px-1.5 text-[10px] font-semibold text-primary">
                              Default
                            </Badge>
                          )}
                        </span>
                        <span className="block truncate text-[11px] text-muted-foreground">{summary}</span>
                      </span>
                    </button>
                    <button
                      type="button"
                      disabled={toggleDefault.isPending}
                      onClick={() => toggleDefault.mutate(v)}
                      title={v.isDefault ? 'Unset default view' : 'Set as default view'}
                      aria-label={v.isDefault ? `Unset ${v.name} as default` : `Set ${v.name} as default`}
                      className={cn(
                        'inline-flex size-7 shrink-0 items-center justify-center rounded-sm transition-colors hover:bg-background/70 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
                        v.isDefault ? 'text-primary' : 'text-muted-foreground hover:text-foreground',
                      )}
                    >
                      <Star className={cn('size-3.5', v.isDefault && 'fill-current')} aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setDeleteTarget(v)}
                      title="Delete view"
                      aria-label={`Delete view ${v.name}`}
                      className="mr-1 inline-flex size-7 shrink-0 items-center justify-center rounded-sm text-muted-foreground transition-colors hover:bg-background/70 hover:text-destructive focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                    >
                      <Trash2 className="size-3.5" aria-hidden="true" />
                    </button>
                  </div>
                );
              })}
            </div>
          )}

          <Separator className="my-2.5" />

          {drafting ? (
            <div className="flex items-center gap-1.5">
              <Input
                autoFocus
                value={name}
                onChange={(e) => setName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') handleSave();
                  if (e.key === 'Escape') {
                    e.stopPropagation();
                    setDrafting(false);
                  }
                }}
                maxLength={60}
                placeholder="View name…"
                className="h-8 text-xs"
                aria-label="View name"
              />
              <Button size="sm" className="h-8 shrink-0" disabled={!name.trim() || createView.isPending} onClick={handleSave}>
                {createView.isPending ? <Loader2 className="size-3.5 animate-spin" aria-hidden="true" /> : 'Save'}
              </Button>
            </div>
          ) : (
            <Button
              variant="ghost"
              size="sm"
              className="h-8 w-full justify-start gap-2 px-2 text-xs text-primary hover:text-primary"
              onClick={() => setDrafting(true)}
            >
              <Plus className="size-3.5" aria-hidden="true" />
              Save current view
            </Button>
          )}
        </PopoverContent>
      </Popover>

      <Dialog open={!!deleteTarget} onOpenChange={(o) => !o && !removeView.isPending && setDeleteTarget(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Delete saved view?</DialogTitle>
            <DialogDescription>
              “{deleteTarget?.name}” will be removed from your saved views. This does not change any clinic records.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDeleteTarget(null)} disabled={removeView.isPending}>
              Cancel
            </Button>
            <Button
              variant="destructive"
              onClick={() => deleteTarget && removeView.mutate(deleteTarget)}
              disabled={removeView.isPending}
            >
              {removeView.isPending && <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />}
              Delete view
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
