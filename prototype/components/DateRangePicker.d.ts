export interface DateRangeValue {
  /** ISO date string 'YYYY-MM-DD', or '' if unset */
  from: string;
  /** ISO date string 'YYYY-MM-DD', or '' if unset */
  to: string;
}

export interface DateRangePickerProps {
  /** Currently-applied range */
  value?: DateRangeValue;
  /** Called with the new range when the user clicks Apply, or clears */
  onApply: (next: DateRangeValue) => void;
  /** Trigger label shown when no range is set. Default "Date range" */
  placeholder?: string;
  /** Inline style on the wrapping element (e.g. width) */
  style?: React.CSSProperties;
}

/**
 * DateRangePicker — the VitalHIS standard "From / To" date filter. Renders a
 * trigger button showing the applied range plus prev/next paging (shifts the
 * whole range back/forward by its own span), and on click a popover with
 * quick presets (Today, Yesterday, This/Last week, Past two weeks, This/Last
 * month, This/Last year) alongside a real two-month calendar grid (click a
 * day to start a custom range, a second day to complete it) plus Clear/Apply
 * actions. Presets apply instantly; a custom calendar selection needs Apply.
 *
 * Use this everywhere a date range needs to be picked — never hand-roll a
 * From/To popover with raw `<input type="date">` fields.
 */
export declare function DateRangePicker(props: DateRangePickerProps): JSX.Element;
