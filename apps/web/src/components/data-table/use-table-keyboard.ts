import { useEffect, useState, type RefObject } from 'react';
import { hasOpenOverlay, isTypingTarget } from '@/lib/shortcuts';

/**
 * Table-level keyboard controls (single source of truth in `src/lib/shortcuts.ts`).
 * Handles: `/`, `J`/`↓`, `K`/`↑`, `Enter`, `X`, `Shift+X`, `Esc`, `E`, `Delete`,
 * `F`, `Shift+F`, `G`, `V`, `[`, `]`, `Alt+←`, `Alt+→`.
 */
export function useTableKeyboard<T extends { id: string }>(opts: {
  rows: T[];
  enabled?: boolean;
  headerHeight: number;
  scrollContainerRef: RefObject<HTMLElement | null>;
  searchInputRef: RefObject<HTMLInputElement | null>;
  resetDeps: readonly unknown[];
  canSelect?: boolean;
  selected: ReadonlySet<string>;
  onToggleSelect?: (id: string) => void;
  onToggleSelectAll?: () => void;
  onClearSelection?: () => void;
  onOpenRow?: (row: T) => void;
  onEditRow?: (row: T) => void;
  onDeleteSelected?: () => void;
  /** E with rows selected: edit them together (takes precedence over onEditRow). */
  onEditSelected?: () => void;
  onOpenFilter?: () => void;
  onOpenAdvanced?: () => void;
  onOpenGroupBy?: () => void;
  onOpenViews?: () => void;
  onPrevTab?: () => void;
  onNextTab?: () => void;
  onPrevPage?: () => void;
  onNextPage?: () => void;
}) {
  const [focusIndex, setFocusIndex] = useState(-1);

  // Reset row focus whenever the dataset view changes (page, tab, filters, grouping).
  useEffect(() => {
    setFocusIndex(-1);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, opts.resetDeps);

  // Keep focused row scrolled into view inside the table scroll container.
  useEffect(() => {
    if (focusIndex < 0 || focusIndex >= opts.rows.length) return;
    const container = opts.scrollContainerRef.current;
    if (!container) return;
    const rowId = opts.rows[focusIndex]!.id;
    const rowEl = container.querySelector<HTMLElement>(`[data-row-id="${CSS.escape(rowId)}"]`);
    if (!rowEl) return;
    const er = rowEl.getBoundingClientRect();
    const sr = container.getBoundingClientRect();
    if (er.top < sr.top + opts.headerHeight) {
      container.scrollTop -= sr.top + opts.headerHeight - er.top + 4;
    } else if (er.bottom > sr.bottom) {
      container.scrollTop += er.bottom - sr.bottom + 8;
    }
  }, [focusIndex, opts.rows, opts.headerHeight, opts.scrollContainerRef]);

  useEffect(() => {
    if (opts.enabled === false) return;

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey) return;
      if (isTypingTarget(e.target) || hasOpenOverlay()) return;

      // Alt+← / Alt+→ for pagination
      if (e.altKey && !e.shiftKey) {
        if (e.key === 'ArrowLeft' && opts.onPrevPage) {
          e.preventDefault();
          opts.onPrevPage();
          return;
        }
        if (e.key === 'ArrowRight' && opts.onNextPage) {
          e.preventDefault();
          opts.onNextPage();
          return;
        }
        return;
      }

      if (e.altKey) return;

      const k = e.key;

      if (k === '/' && !e.shiftKey) {
        if (opts.searchInputRef.current) {
          e.preventDefault();
          opts.searchInputRef.current.focus();
          opts.searchInputRef.current.select();
        }
        return;
      }

      if (k === '[' && !e.shiftKey && opts.onPrevTab) {
        e.preventDefault();
        opts.onPrevTab();
        return;
      }
      if (k === ']' && !e.shiftKey && opts.onNextTab) {
        e.preventDefault();
        opts.onNextTab();
        return;
      }

      if (k === 'F' && e.shiftKey && opts.onOpenAdvanced) {
        e.preventDefault();
        opts.onOpenAdvanced();
        return;
      }
      if (k === 'f' && !e.shiftKey && opts.onOpenFilter) {
        e.preventDefault();
        opts.onOpenFilter();
        return;
      }
      if (k === 'g' && !e.shiftKey && opts.onOpenGroupBy) {
        e.preventDefault();
        opts.onOpenGroupBy();
        return;
      }
      if (k === 'v' && !e.shiftKey && opts.onOpenViews) {
        e.preventDefault();
        opts.onOpenViews();
        return;
      }

      if (k === 'Escape') {
        if (opts.selected.size > 0 || focusIndex >= 0) {
          opts.onClearSelection?.();
          setFocusIndex(-1);
        }
        return;
      }

      if (k === 'X' && e.shiftKey && opts.canSelect && opts.rows.length > 0) {
        e.preventDefault();
        opts.onToggleSelectAll?.();
        return;
      }

      if (k === 'Delete' && opts.selected.size > 0 && opts.onDeleteSelected) {
        e.preventDefault();
        opts.onDeleteSelected();
        return;
      }

      if (k === 'e' && !e.shiftKey && opts.selected.size > 0 && opts.onEditSelected) {
        e.preventDefault();
        opts.onEditSelected();
        return;
      }

      if (opts.rows.length === 0) return;

      if ((k === 'j' && !e.shiftKey) || k === 'ArrowDown') {
        e.preventDefault();
        setFocusIndex((i) => Math.min(i < 0 ? 0 : i + 1, opts.rows.length - 1));
        return;
      }
      if ((k === 'k' && !e.shiftKey) || k === 'ArrowUp') {
        e.preventDefault();
        setFocusIndex((i) => Math.max(i < 0 ? opts.rows.length - 1 : i - 1, 0));
        return;
      }

      const focused = focusIndex >= 0 && focusIndex < opts.rows.length ? opts.rows[focusIndex] : undefined;
      if (!focused) return;

      if (k === 'Enter' && opts.onOpenRow) {
        e.preventDefault();
        opts.onOpenRow(focused);
        return;
      }
      if (k === 'x' && !e.shiftKey && opts.canSelect && opts.onToggleSelect) {
        e.preventDefault();
        opts.onToggleSelect(focused.id);
        return;
      }
      if (k === 'e' && !e.shiftKey && opts.onEditRow) {
        e.preventDefault();
        opts.onEditRow(focused);
        return;
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [opts, focusIndex]);

  const focusedId = focusIndex >= 0 && focusIndex < opts.rows.length ? opts.rows[focusIndex]!.id : null;

  return { focusIndex, focusedId, setFocusIndex };
}
