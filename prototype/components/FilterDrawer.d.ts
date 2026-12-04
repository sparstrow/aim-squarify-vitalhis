export interface FilterOption {
  /** Stable value used for matching / selection state */
  value: string;
  /** Display label; defaults to `value` */
  label?: string;
  /** Result count shown at the right edge of the row, e.g. "(12)" */
  count?: number;
  /** Optional visual marker shown before the label — mirrors how this same field
   * is represented elsewhere in the product (the Status column's color dot, a
   * Practitioner/Client's avatar), so a facet's option list never falls back to
   * plain text when the rest of the UI uses color/avatar to identify it. Omit
   * for fields with no such treatment (e.g. Room). */
  swatch?: {
    /** 'status' draws the same dot color as StatusBadge for the given `status` key.
     * 'dot' is a custom-colored circle/square (e.g. per appointment-type color).
     * 'avatar' draws initials in a deterministic palette color derived from the
     * option's label/value — matches the person avatars used in tables/chips. */
    kind: 'status' | 'dot' | 'avatar';
    /** Status key for kind:'status' — same vocabulary as StatusBadge's `status` prop */
    status?: string;
    /** CSS color for kind:'dot' */
    color?: string;
    /** 'circle' (default) or 'square', for kind:'dot' */
    shape?: 'circle' | 'square';
  };
}

export interface FilterSectionDef {
  /** Key this section's selections live under in the value/draft map */
  key: string;
  /** Section heading, e.g. "Practitioner" */
  label: string;
  /** Selectable values for this facet */
  options: FilterOption[];
  /** Show a search-within-section input. Defaults to true; every section also gets a "Select all" checkbox (scoped to the current search match). Pass false to hide the search input for a section with few options. */
  searchable?: boolean;
  /** Whether the section starts expanded. Default false (collapsed). */
  defaultOpen?: boolean;
}

export interface FilterDrawerProps {
  /** Whether the drawer is visible */
  open: boolean;
  /** Called on backdrop click, Escape, or the close (x) button — discards any unapplied draft */
  onClose: () => void;
  /** One entry per filterable field, rendered as a collapsible section, in order */
  sections: FilterSectionDef[];
  /** Currently-applied selections, keyed by section key — seeds the draft each time the drawer opens */
  value: Record<string, string[]>;
  /** Called with the new selection map when the user applies the draft */
  onApply: (next: Record<string, string[]>) => void;
  /** Drawer heading. Default "Filters" */
  title?: string;
  /** Drawer width in px. Default 300 */
  width?: number;
  /** Live result count for the current draft, shown on the apply button as "Show N results" */
  previewCount?: (draft: Record<string, string[]>) => number;
  /** Noun used in the apply button when previewCount is set. Default "results" */
  resultNoun?: string;
}

/**
 * FilterDrawer — the VitalHIS standard for filtering any list/table/calendar
 * that can grow past a handful of facet values (clients, staff, appointments…).
 * A single trigger opens a right-side panel listing every facet as its own
 * collapsible, independently-searchable section, so neither the number of
 * facets nor the number of values per facet ever crowds a toolbar.
 *
 * The host page owns the trigger button and any applied-filter chips — this
 * component only renders the slide-over panel itself (backdrop + sections +
 * Reset/Apply footer), driven by `open`/`value`/`onApply`.
 */
export declare function FilterDrawer(props: FilterDrawerProps): JSX.Element | null;
