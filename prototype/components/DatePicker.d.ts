export interface DatePickerProps {
  /** Selected date as an ISO string 'YYYY-MM-DD', or '' if unset */
  value?: string;
  /** Called with the new ISO date string (or '' on Clear) */
  onChange: (next: string) => void;
  /** Shown when value is empty. Default "Select date…" */
  placeholder?: string;
  /** Earliest selectable date, ISO 'YYYY-MM-DD'. Also floors the year list. */
  minDate?: string;
  /** Latest selectable date, ISO 'YYYY-MM-DD'. Also caps the year list (e.g. today for a date of birth). */
  maxDate?: string;
  /** Inline style on the wrapping element (e.g. width, gridColumn span) */
  style?: React.CSSProperties;
}

/**
 * DatePicker — the VitalHIS standard single-date field. Renders a bordered
 * trigger control (same visual weight as other DS text inputs) showing the
 * selected date in long form, and a popover with a real calendar grid on
 * click. The caption is a month button and a year button: clicking either
 * swaps the grid for a month picker / scrollable year list (auto-scrolled to
 * the cursor year), so distant dates like a date of birth are two clicks
 * rather than hundreds of month steps. Arrows still step month by month.
 * Days outside minDate/maxDate render disabled.
 *
 * Use this for every single-date field in the product — never a raw
 * `<input type="date">`.
 */
export declare function DatePicker(props: DatePickerProps): JSX.Element;
