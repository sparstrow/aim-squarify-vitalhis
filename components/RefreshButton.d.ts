export interface RefreshButtonProps {
  /** Idle button text. Default 'Refresh'. */
  label?: string;
  /** Optional text swap while loading (e.g. 'Refreshing…'). Defaults to `label` unchanged. */
  loadingLabel?: string;
  /** Controlled — host sets true before the fetch, false when it resolves. */
  loading?: boolean;
  onClick?: () => void;
  variant?: 'primary' | 'secondary' | 'ghost';
  size?: 'sm' | 'md' | 'lg';
  /** Permission/precondition gate, independent of `loading`. */
  disabled?: boolean;
  /** Tooltip shown when disabled (not loading) — reason the action is unavailable. */
  disabledReason?: string;
  /** Render as a square icon-only button (uses `label`/`loadingLabel` as the accessible name + tooltip). */
  iconOnly?: boolean;
  style?: React.CSSProperties;
}

/** Reload/refresh action button. While `loading`, the icon swaps to an
 * animated ECG trace (a scrolling cardiac-monitor sweep) instead of a plain
 * spinner. Respects prefers-reduced-motion (falls back to an opacity pulse). */
export declare function RefreshButton(props: RefreshButtonProps): JSX.Element;
