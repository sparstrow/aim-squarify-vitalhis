import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { TABLE_DENSITIES, type TableDensity, type TableKey, type TableViewConfig } from '@vitalhis/shared';
import type { PinnedMap, PinSide, TableColumnDef } from './types';

/**
 * Per-table display preferences persisted to `localStorage` under `vitalhis.table.<key>`.
 * Holds ONLY non-PHI display state: density, visible columns/order, pinned columns,
 * groupBy field, and which column keys the user has already seen. Collapsed group keys, filter trees, and search text are NEVER stored here.
 */

interface StoredPrefs {
  density: TableDensity;
  /** Visible non-locked column keys in display order. */
  columns: string[];
  pinned: PinnedMap;
  groupBy: string;
  collapsedGroups: string[];
  /** Every non-locked column key this browser has offered, so columns added later show up once. */
  seen: string[];
}

/**
 * Show columns the user has never been offered (added to the table since their prefs were saved), each
 * after the column it follows by default. Hidden columns they have seen stay hidden.
 */
function addNewColumns(columns: string[], seen: ReadonlySet<string>, allColumns: TableColumnDef[]): string[] {
  const unlocked = allColumns.filter((c) => !c.locked).map((c) => c.key);
  const optional = new Set(allColumns.filter((c) => c.optional).map((c) => c.key));
  const next = [...columns];
  unlocked.forEach((key, i) => {
    if (optional.has(key) || seen.has(key) || next.includes(key)) return;
    let at = 0;
    for (let j = i - 1; j >= 0; j--) {
      const idx = next.indexOf(unlocked[j]!);
      if (idx !== -1) {
        at = idx + 1;
        break;
      }
    }
    next.splice(at, 0, key);
  });
  return next;
}

const withSeen = (seen: Iterable<string>, allColumns: TableColumnDef[]) => [
  ...new Set([...seen, ...allColumns.filter((c) => !c.locked).map((c) => c.key)]),
];

function isDensity(v: unknown): v is TableDensity {
  return typeof v === 'string' && (TABLE_DENSITIES as readonly string[]).includes(v);
}

function loadPrefs(
  storageKey: string,
  allColumns: TableColumnDef[],
  defaultColumns: string[],
  defaultPinned: PinnedMap,
  validGroupBys: readonly string[],
  defaultDensity: TableDensity,
): StoredPrefs {
  const fallback: StoredPrefs = {
    density: defaultDensity,
    columns: defaultColumns,
    pinned: defaultPinned,
    groupBy: 'none',
    collapsedGroups: [],
    seen: withSeen([], allColumns),
  };
  try {
    const raw = localStorage.getItem(storageKey);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<StoredPrefs> | null;
    if (!parsed || typeof parsed !== 'object') return fallback;

    const allKeys = new Set(allColumns.map((c) => c.key));
    const unlockKeys = new Set(allColumns.filter((c) => !c.locked).map((c) => c.key));

    const density = isDensity(parsed.density) ? parsed.density : fallback.density;
    const storedCols = Array.isArray(parsed.columns) ? parsed.columns.filter((k): k is string => typeof k === 'string') : null;
    // Prefs saved before `seen` existed: treat their visible columns as the ones seen.
    const seenBefore = Array.isArray(parsed.seen) ? parsed.seen.filter((k): k is string => typeof k === 'string') : (storedCols ?? []);
    const columns = storedCols
      ? addNewColumns(storedCols.filter((k) => unlockKeys.has(k)), new Set(seenBefore), allColumns)
      : fallback.columns;

    const pinned: PinnedMap = {};
    if (parsed.pinned && typeof parsed.pinned === 'object' && !Array.isArray(parsed.pinned)) {
      for (const [k, side] of Object.entries(parsed.pinned)) {
        if (allKeys.has(k) && (side === 'left' || side === 'right')) pinned[k] = side;
      }
    } else {
      Object.assign(pinned, defaultPinned);
    }

    const groupBy = typeof parsed.groupBy === 'string' && validGroupBys.includes(parsed.groupBy) ? parsed.groupBy : 'none';
    // Collapsed groups are never read from storage: their keys can be client names.
    return { density, columns, pinned, groupBy, collapsedGroups: [], seen: withSeen(seenBefore, allColumns) };
  } catch {
    return fallback;
  }
}

export function useTablePrefs<G extends string = string>(opts: {
  tableKey: TableKey;
  allColumns: TableColumnDef[];
  defaultPinned?: PinnedMap;
  validGroupBys: readonly G[];
  /** Row height until someone picks one under Display. */
  defaultDensity?: TableDensity;
  /** Pass false while async dynamic columns are still loading so localStorage is not overwritten prematurely. */
  ready?: boolean;
}) {
  const ready = opts.ready ?? true;
  const defaultDensity = opts.defaultDensity ?? 'standard';
  const storageKey = `vitalhis.table.${opts.tableKey}`;
  const defaultColumns = useMemo(() => opts.allColumns.filter((c) => !c.locked && !c.optional).map((c) => c.key), [opts.allColumns]);
  const defaultPinned = useMemo(() => opts.defaultPinned ?? {}, [opts.defaultPinned]);

  const [prefs, setPrefs] = useState<StoredPrefs>(() =>
    loadPrefs(storageKey, opts.allColumns, defaultColumns, defaultPinned, opts.validGroupBys, defaultDensity),
  );
  const hydratedWhenReady = useRef(ready);

  // If new dynamic columns appear (e.g. location/room or template rate columns finish loading), keep valid keys cleanly.
  const allKeysSignature = opts.allColumns.map((c) => c.key).join(',');
  useEffect(() => {
    if (!ready) return;
    if (!hydratedWhenReady.current) {
      hydratedWhenReady.current = true;
      setPrefs(loadPrefs(storageKey, opts.allColumns, defaultColumns, defaultPinned, opts.validGroupBys, defaultDensity));
      return;
    }
    setPrefs((cur) => {
      const validUnlock = new Set(opts.allColumns.filter((c) => !c.locked).map((c) => c.key));
      const validAll = new Set(opts.allColumns.map((c) => c.key));
      const nextCols = cur.columns.filter((k) => validUnlock.has(k));
      // Also check localStorage in case dynamic columns were previously saved before options loaded.
      const stored = loadPrefs(storageKey, opts.allColumns, defaultColumns, defaultPinned, opts.validGroupBys, defaultDensity);
      const baseCols = nextCols.length === cur.columns.length && stored.columns.length > nextCols.length ? stored.columns : nextCols;
      const mergedCols = addNewColumns(baseCols, new Set(cur.seen), opts.allColumns);
      const nextSeen = withSeen(cur.seen, opts.allColumns);
      const nextPinned: PinnedMap = {};
      for (const [k, v] of Object.entries(cur.pinned)) {
        if (validAll.has(k)) nextPinned[k] = v;
      }
      if (
        mergedCols.join(',') === cur.columns.join(',') &&
        nextSeen.length === cur.seen.length &&
        Object.keys(nextPinned).length === Object.keys(cur.pinned).length
      ) {
        return cur;
      }
      return { ...cur, columns: mergedCols, pinned: nextPinned, seen: nextSeen };
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [allKeysSignature, ready]);

  useEffect(() => {
    if (!ready || !hydratedWhenReady.current) return;
    try {
      // Never persist collapsed group keys: grouped by client they are client names (PHI).
      const { collapsedGroups: _omit, ...persisted } = prefs;
      localStorage.setItem(storageKey, JSON.stringify(persisted));
    } catch {
      // Ignore storage quota / private mode failures.
    }
  }, [storageKey, prefs, ready]);

  const visibleColumns = useMemo(() => {
    const byKey = new Map(opts.allColumns.map((c) => [c.key, c]));
    const locked = opts.allColumns.filter((c) => c.locked);
    const ordered = prefs.columns.map((k) => byKey.get(k)).filter((c): c is TableColumnDef => !!c && !c.locked);
    return [...locked, ...ordered];
  }, [opts.allColumns, prefs.columns]);

  const setDensity = useCallback((density: TableDensity) => setPrefs((p) => ({ ...p, density })), []);
  const setColumns = useCallback((columns: string[]) => setPrefs((p) => ({ ...p, columns })), []);
  const resetColumns = useCallback(
    () => setPrefs((p) => ({ ...p, columns: defaultColumns, pinned: defaultPinned })),
    [defaultColumns, defaultPinned],
  );
  const setPinned = useCallback((pinned: PinnedMap) => setPrefs((p) => ({ ...p, pinned })), []);
  const togglePin = useCallback((key: string, side: PinSide) => {
    setPrefs((p) => {
      const next = { ...p.pinned };
      if (next[key] === side) delete next[key];
      else next[key] = side;
      return { ...p, pinned: next };
    });
  }, []);
  const setGroupBy = useCallback((groupBy: G) => setPrefs((p) => ({ ...p, groupBy, collapsedGroups: [] })), []);

  const collapsedSet = useMemo(() => new Set(prefs.collapsedGroups), [prefs.collapsedGroups]);

  const toggleGroupCollapsed = useCallback((key: string) => {
    setPrefs((p) => {
      const set = new Set(p.collapsedGroups);
      if (set.has(key)) set.delete(key);
      else set.add(key);
      return { ...p, collapsedGroups: [...set] };
    });
  }, []);

  const collapseAllGroups = useCallback((keys: string[]) => {
    setPrefs((p) => ({ ...p, collapsedGroups: keys }));
  }, []);

  const expandAllGroups = useCallback(() => {
    setPrefs((p) => ({ ...p, collapsedGroups: [] }));
  }, []);

  const applyViewDisplayPrefs = useCallback(
    (config: TableViewConfig) => {
      const validUnlock = new Set(opts.allColumns.filter((c) => !c.locked).map((c) => c.key));
      const validAll = new Set(opts.allColumns.map((c) => c.key));
      setPrefs((p) => ({
        ...p,
        ...(config.density && isDensity(config.density) ? { density: config.density } : {}),
        ...(config.columns ? { columns: config.columns.filter((k) => validUnlock.has(k)) } : {}),
        ...(config.pinned
          ? {
              pinned: Object.fromEntries(
                Object.entries(config.pinned).filter(([k, v]) => validAll.has(k) && (v === 'left' || v === 'right')),
              ),
            }
          : {}),
        ...(config.groupBy && (opts.validGroupBys as readonly string[]).includes(config.groupBy)
          ? { groupBy: config.groupBy, collapsedGroups: [] }
          : {}),
      }));
    },
    [opts.allColumns, opts.validGroupBys],
  );

  return {
    density: prefs.density,
    columns: prefs.columns,
    defaultColumns,
    visibleColumns,
    pinned: prefs.pinned,
    groupBy: prefs.groupBy as G,
    collapsedGroups: collapsedSet,
    setDensity,
    setColumns,
    resetColumns,
    setPinned,
    togglePin,
    setGroupBy,
    toggleGroupCollapsed,
    collapseAllGroups,
    expandAllGroups,
    applyViewDisplayPrefs,
  };
}
