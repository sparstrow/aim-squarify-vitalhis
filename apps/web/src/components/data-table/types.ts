import type { LucideIcon } from 'lucide-react';
import type { FilterOp, TableDensity } from '@vitalhis/shared';

export const DENSITY_METRICS: Record<TableDensity, { label: string; headerHeight: number; rowHeight: number; bars: number }> = {
  compact: { label: 'Compact', headerHeight: 34, rowHeight: 40, bars: 5 },
  standard: { label: 'Standard', headerHeight: 36, rowHeight: 47, bars: 4 },
  comfortable: { label: 'Comfortable', headerHeight: 38, rowHeight: 54, bars: 3 },
};

export interface TableColumnDef {
  key: string;
  label: string;
  /** Fixed pixel width used for horizontal scrolling and sticky frozen column offsets. */
  width: number;
  /** Locked columns cannot be hidden (can still be frozen). */
  locked?: boolean;
  align?: 'start' | 'end';
  sortKey?: string;
}

export type FilterFieldKind = 'enum' | 'boolean' | 'number' | 'date' | 'text';

export interface FilterOptionItem {
  /** Empty string '' represents NULL / "Not set". */
  value: string;
  label: string;
  count?: number;
}

export interface FilterFieldDef<F extends string = string> {
  key: F;
  label: string;
  kind: FilterFieldKind;
  icon?: LucideIcon;
  options?: FilterOptionItem[];
  /** Unit hint for numeric inputs, e.g. 'min'. */
  unit?: string;
  /** Optional explicit operator list (e.g. to omit text ops on ID-backed enum fields). */
  ops?: FilterOp[];
  /** Whether to show this field in the quick Filter dropdown (enum/boolean by default). */
  quickFilter?: boolean;
}

export interface GroupByOption<G extends string = string> {
  key: G;
  label: string;
}

export interface StatusTabItem<T extends string = string> {
  id: T;
  label: string;
  count?: number;
}

export type PinSide = 'left' | 'right';
export type PinnedMap = Record<string, PinSide>;

export interface FrozenLayout {
  ordered: TableColumnDef[];
  leftOffsets: Record<string, number>;
  rightOffsets: Record<string, number>;
  lastLeftKey: string | null;
  firstRightKey: string | null;
  totalWidth: number;
}

export const SELECT_COL_WIDTH = 40;

/**
 * Partition visible columns into frozen-left, middle, and frozen-right and compute
 * exact cumulative sticky offsets from each column's fixed width.
 */
export function computeFrozenLayout(
  visibleColumns: TableColumnDef[],
  pinned: PinnedMap,
  hasSelectCol: boolean,
): FrozenLayout {
  const left = visibleColumns.filter((c) => pinned[c.key] === 'left');
  const mid = visibleColumns.filter((c) => !pinned[c.key]);
  const right = visibleColumns.filter((c) => pinned[c.key] === 'right');
  const ordered = [...left, ...mid, ...right];

  const leftOffsets: Record<string, number> = {};
  let lRun = hasSelectCol ? SELECT_COL_WIDTH : 0;
  for (const c of left) {
    leftOffsets[c.key] = lRun;
    lRun += c.width;
  }

  const rightOffsets: Record<string, number> = {};
  let rRun = 0;
  for (let i = right.length - 1; i >= 0; i--) {
    const c = right[i]!;
    rightOffsets[c.key] = rRun;
    rRun += c.width;
  }

  const totalWidth = (hasSelectCol ? SELECT_COL_WIDTH : 0) + ordered.reduce((sum, c) => sum + c.width, 0);

  return {
    ordered,
    leftOffsets,
    rightOffsets,
    lastLeftKey: left.length > 0 ? left[left.length - 1]!.key : null,
    firstRightKey: right.length > 0 ? right[0]!.key : null,
    totalWidth,
  };
}
