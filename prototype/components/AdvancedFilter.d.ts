import type { FilterOption } from './FilterDrawer';

/** Field vocabulary shared with QuickFilter/FilterDrawer, plus a `kind` that
 * selects the operator set. Enum fields also carry `options` (same shape as a
 * FilterDrawer section). */
export type AdvancedFieldKind = 'enum' | 'text' | 'date' | 'number';

export interface AdvancedFieldDef {
  /** Key the condition + host valueOf() use to identify this field */
  key: string;
  /** Display label in the field dropdown */
  label: string;
  /** Selects the operator set + value editor */
  kind: AdvancedFieldKind;
  /** Selectable values — required for `kind: 'enum'`, ignored otherwise */
  options?: FilterOption[];
  /** Placeholder unit shown in a number input (e.g. "minutes") */
  unit?: string;
}

/** enum: any (is / is any of) · none (is not).  text: contains · ncontains ·
 * is · nis.  date: on · before · after · between.  number: eq · neq · gt · lt ·
 * between. */
export type AdvancedOp =
  | 'any' | 'none'
  | 'contains' | 'ncontains' | 'is' | 'nis'
  | 'on' | 'before' | 'after' | 'between'
  | 'eq' | 'neq' | 'gt' | 'lt';

export interface AdvancedCondition {
  /** Stable id (React key + reorder safety) */
  id: string;
  /** Field key (matches an AdvancedFieldDef.key) */
  field: string;
  op: AdvancedOp;
  /** enum ⇒ string[]; text ⇒ string; date ⇒ ISO 'YYYY-MM-DD'; number ⇒ string */
  value: string | string[];
  /** Upper bound for `between` (date ISO / number string) */
  value2?: string;
}

/** A nested boolean group: its own match + a list of rules (conditions or
 * further groups), enabling `(A AND B) OR (C AND D)`. */
export interface AdvancedGroup {
  id: string;
  kind: 'group';
  match: 'all' | 'any';
  rules: AdvancedRule[];
}

export type AdvancedRule = AdvancedCondition | AdvancedGroup;

/** The filter model IS the root group: `match` + `rules` (each a condition or
 * a nested group). */
export interface AdvancedFilterState {
  /** 'all' ⇒ AND across rules; 'any' ⇒ OR */
  match: 'all' | 'any';
  rules: AdvancedRule[];
}

export interface AdvancedFilterProps {
  /** Every filterable field, in the order they appear in the field dropdown */
  fields: AdvancedFieldDef[];
  /** Currently-applied model — seeds the drawer when opened */
  value: AdvancedFilterState;
  /** Called just before the drawer opens (host seeds `value` from quick chips here) */
  onOpen?: () => void;
  /** Called with the cleaned model when the user applies the draft */
  onApply: (next: AdvancedFilterState) => void;
  /** Live count for the current draft, shown on the apply button */
  previewCount?: (draft: AdvancedFilterState) => number;
  /** Noun in the apply button. Default "results" */
  resultNoun?: string;
  /** Drawer heading. Default "Advanced filter" */
  title?: string;
  /** Optional footnote rendered under the condition list */
  note?: React.ReactNode;
  /** Trigger button label. Default "Advanced" */
  label?: string;
}

/**
 * AdvancedFilter — the VitalHIS condition-builder for lists that have outgrown
 * QuickFilter's enumerable-facet checklists. A trigger button opens a right-side
 * drawer holding a nested boolean **group builder** — each group has its own
 * Match All/Any over a list of rules, and a rule is either a typed condition
 * (`[field] [operator] [value]`, operators derived per field kind) or a further
 * group, so you can express `(Type is Physio AND Provider is Chen) OR
 * (Status is Pending AND Date before Fri)`. This is the capability QuickFilter
 * structurally cannot offer — OR across fields, operators on non-enum fields,
 * and nesting.
 *
 * Still shares ONE filter state with QuickFilter for the trivial case: the
 * static {@link AdvancedFilterModel} helpers seed the builder from quick chips
 * (`fromQuick`) and, when a result is flat + all-AND + enum-only
 * (`isSimple`), collapse it back to chips (`toQuick`) — so simple filters live
 * as chips and only genuinely-advanced ones stay in the builder.
 */
export declare function AdvancedFilter(props: AdvancedFilterProps): JSX.Element;

export declare const AdvancedFilterModel: {
  EMPTY: AdvancedFilterState;
  isGroup(r: AdvancedRule): r is AdvancedGroup;
  isComplete(c: AdvancedCondition, kind: AdvancedFieldKind): boolean;
  /** Total leaf conditions across the tree — the toolbar badge count. */
  count(group: AdvancedFilterState | AdvancedGroup): number;
  /** Any complete leaf anywhere under this group? */
  hasComplete(group: AdvancedFilterState | AdvancedGroup, fields: AdvancedFieldDef[]): boolean;
  condMatch(kind: AdvancedFieldKind, c: AdvancedCondition, raw: unknown): boolean;
  /** Recursively evaluate a group against a record. */
  matchesGroup(record: unknown, group: AdvancedFilterState | AdvancedGroup, fields: AdvancedFieldDef[], valueOf: (record: unknown, fieldKey: string) => unknown): boolean;
  /** Does one record satisfy the whole model? `valueOf(record, fieldKey)` returns the raw comparable. */
  matches(record: unknown, model: AdvancedFilterState, fields: AdvancedFieldDef[], valueOf: (record: unknown, fieldKey: string) => unknown): boolean;
  /** Drop incomplete leaves + empty groups from a model before applying/saving. */
  prune(group: AdvancedFilterState, fields: AdvancedFieldDef[]): AdvancedFilterState;
  /** Seed a flat group from QuickFilter's { filters, filterOps } (enum fields only). */
  fromQuick(filters: Record<string, string[]>, filterOps: Record<string, 'is' | 'is not'>, fields: AdvancedFieldDef[]): AdvancedFilterState;
  /** True when a model is representable as quick chips (flat, all AND, one enum is/is-not condition per field). */
  isSimple(model: AdvancedFilterState, fields: AdvancedFieldDef[]): boolean;
  /** Collapse a simple model back to { filters, filterOps }. */
  toQuick(model: AdvancedFilterState, fields: AdvancedFieldDef[]): { filters: Record<string, string[]>; filterOps: Record<string, 'is not'> };
  /**
   * Plain-language description of the model — the phrase after "where …" in a
   * filter summary (e.g. "Status is any of Confirmed or Pending"). Pure /
   * React-free. `labelFor(fieldKey, value)` maps raw enum/field values to their
   * display label (defaults to the raw value); nested groups render
   * parenthesised with their own and/or; returns '' when nothing is filled in.
   */
  describe(group: AdvancedFilterState | AdvancedGroup, fields: AdvancedFieldDef[], labelFor?: (fieldKey: string, value: unknown) => string): string;
};
