import { useRef, useState, type KeyboardEvent } from 'react';
import { cn } from '@/lib/utils';

/** The longest session Clockify bookings accept (the server refuses more). */
export const SESSION_MINUTES_MAX = 24 * 60;

/** The duration when a session can last that long, else null (blank, zero or over a day). */
export const sessionMinutes = (minutes: number | null): number | null => (minutes !== null && minutes > 0 && minutes <= SESSION_MINUTES_MAX ? minutes : null);

const digits = (s: string, max: number) => s.replace(/\D/g, '').slice(0, max);
const toText = (value: number | null) => (value === null ? { h: '', m: '' } : { h: String(Math.floor(value / 60)), m: String(value % 60).padStart(2, '0') });

export interface DurationFieldProps {
  /** Whole minutes, or null when blank. */
  value: number | null;
  onChange: (value: number | null) => void;
  /** What the up and down arrows add to the minutes. */
  stepMinutes?: number;
  /** Goes on the hours box, so the field's label focuses it. */
  id?: string;
  /** Names the two boxes for screen readers: "<label>: hours". */
  label: string;
  disabled?: boolean;
  className?: string;
  'aria-invalid'?: boolean;
  'aria-describedby'?: string;
}

/**
 * Typed length: hours and minutes in one box, the companion of TimeField. Holds local text while focused, so
 * the parent's value never rewrites what is being typed. Minutes over 59 are fine ("90" is 1 h 30 min) and are
 * tidied up on leaving the field.
 */
export function DurationField({ value, onChange, stepMinutes = 5, id, label, disabled, className, 'aria-invalid': invalid, 'aria-describedby': describedBy }: DurationFieldProps) {
  const [draft, setDraft] = useState<{ h: string; m: string } | null>(null);
  const emptied = useRef(false);
  const hoursRef = useRef<HTMLInputElement>(null);
  const minutesRef = useRef<HTMLInputElement>(null);
  const shown = draft && !disabled ? draft : toText(value);

  const type = (next: { h: string; m: string }) => {
    setDraft(next);
    const total = Number(next.h) * 60 + Number(next.m);
    // Emptied, maybe only to type a new number: tell the parent on leaving the field or Enter.
    emptied.current = total === 0;
    if (total > 0) onChange(total);
  };
  const flushEmptied = () => {
    if (!emptied.current) return;
    emptied.current = false;
    onChange(null);
  };
  const onKeyDown = (step: number) => (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') return flushEmptied();
    if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
    e.preventDefault();
    const now = Number(shown.h) * 60 + Number(shown.m);
    // Up from 1 h 12 goes to 1 h 15, like stepping a time.
    const next = e.key === 'ArrowUp' ? (step === 60 ? now + 60 : (Math.floor(now / step) + 1) * step) : step === 60 ? now - 60 : (Math.ceil(now / step) - 1) * step;
    if (next > 0 && next <= SESSION_MINUTES_MAX) type(toText(next));
  };
  const box = 'min-w-0 rounded-sm bg-transparent text-right tabular-nums outline-none selection:bg-primary selection:text-primary-foreground disabled:cursor-not-allowed';

  return (
    <div
      role="group"
      aria-label={label}
      className={cn(
        'flex h-9 w-full min-w-0 items-center gap-1 rounded-md border border-input bg-transparent px-3 text-base whitespace-nowrap shadow-xs transition-[color,box-shadow] md:text-sm dark:bg-input/30',
        'focus-within:border-ring focus-within:ring-[3px] focus-within:ring-ring/50',
        invalid && 'border-destructive ring-destructive/20 dark:ring-destructive/40',
        disabled && 'cursor-not-allowed opacity-50',
        className,
      )}
      onFocus={() => setDraft((d) => d ?? toText(value))}
      onBlur={(e) => {
        if (e.currentTarget.contains(e.relatedTarget)) return;
        flushEmptied();
        setDraft(null);
      }}
      onClick={(e) => {
        // A click on "h", "min" or the space around them goes to the number before it.
        if (disabled || e.target instanceof HTMLInputElement || !minutesRef.current) return;
        (e.clientX < minutesRef.current.getBoundingClientRect().left ? hoursRef : minutesRef).current?.focus();
      }}
    >
      <input
        ref={hoursRef}
        id={id}
        type="text"
        inputMode="numeric"
        autoComplete="off"
        placeholder="0"
        className={cn(box, 'w-[2ch]')}
        value={shown.h}
        disabled={disabled}
        aria-label={`${label}: hours`}
        aria-invalid={invalid || undefined}
        aria-describedby={describedBy}
        onFocus={(e) => e.currentTarget.select()}
        onClick={(e) => e.currentTarget.select()}
        onChange={(e) => type({ ...shown, h: digits(e.target.value, 2) })}
        onKeyDown={onKeyDown(60)}
      />
      <span className="text-muted-foreground" aria-hidden="true">
        h
      </span>
      <input
        ref={minutesRef}
        type="text"
        inputMode="numeric"
        autoComplete="off"
        placeholder="00"
        className={cn(box, shown.m.length > 2 ? 'w-[3ch]' : 'w-[2ch]')}
        value={shown.m}
        disabled={disabled}
        aria-label={`${label}: minutes`}
        aria-invalid={invalid || undefined}
        aria-describedby={describedBy}
        onFocus={(e) => e.currentTarget.select()}
        onClick={(e) => e.currentTarget.select()}
        onChange={(e) => type({ ...shown, m: digits(e.target.value, 3) })}
        onKeyDown={onKeyDown(stepMinutes)}
      />
      <span className="text-muted-foreground" aria-hidden="true">
        min
      </span>
    </div>
  );
}
