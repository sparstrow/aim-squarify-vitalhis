import { useEffect, useId, useRef, useState, type Ref } from 'react';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { cn } from '@/lib/utils';

export type TimeStepMinutes = 1 | 5 | 15;

const COMPLETE_TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const WITH_SECONDS = /^([01]\d|2[0-3]):[0-5]\d:/;

/** True when `value` is a complete HH:MM time that isn't on `stepMinutes` (blank and "24:00" return false). */
export function offStep(value: string, stepMinutes: TimeStepMinutes): boolean {
  if (!COMPLETE_TIME.test(value)) return false;
  return Number(value.slice(3, 5)) % stepMinutes !== 0;
}

/** One hour after `start`, kept on `stepMinutes` and at most the last step before midnight (e.g. 23:45 for 15). */
function defaultEndAfter(start: string, stepMinutes: TimeStepMinutes): string {
  if (!COMPLETE_TIME.test(start)) return '17:00';
  const startMin = Number(start.slice(0, 2)) * 60 + Number(start.slice(3, 5));
  const maxMin = 24 * 60 - stepMinutes;
  const mins = Math.min(maxMin, Math.ceil((startMin + 60) / stepMinutes) * stepMinutes);
  return `${String(Math.floor(mins / 60)).padStart(2, '0')}:${String(mins % 60).padStart(2, '0')}`;
}

export interface TimeFieldProps {
  /** "HH:MM" or "". */
  value: string;
  onChange: (value: string) => void;
  stepMinutes: TimeStepMinutes;
  min?: string;
  id?: string;
  disabled?: boolean;
  required?: boolean;
  className?: string;
  'aria-label'?: string;
  'aria-invalid'?: boolean | 'true' | 'false';
  'aria-describedby'?: string;
  ref?: Ref<HTMLInputElement>;
}

/**
 * Typed time-of-day input. Holds local text while focused so a parent that refuses or clamps
 * a value never wipes what the user is typing; once blurred it always mirrors `value`.
 */
export function TimeField({
  value,
  onChange,
  stepMinutes,
  min,
  id,
  disabled,
  required,
  className,
  'aria-label': ariaLabel,
  'aria-invalid': ariaInvalid,
  'aria-describedby': ariaDescribedBy,
  ref,
}: TimeFieldProps) {
  const [focused, setFocused] = useState(false);
  const [draft, setDraft] = useState(value);
  const halfTyped = useRef(false);
  const shown = focused && !disabled ? draft : value;
  const invalid = ariaInvalid === true || ariaInvalid === 'true' || offStep(shown, stepMinutes);

  // A half-typed time reads as "". Tell the parent only once the user leaves the field or presses
  // Enter, so forms don't flash an error between two digits.
  const flushHalfTyped = () => {
    if (!halfTyped.current) return;
    halfTyped.current = false;
    onChange('');
  };

  return (
    <Input
      ref={ref}
      id={id}
      type="time"
      step={stepMinutes * 60}
      min={min}
      value={shown}
      disabled={disabled}
      required={required}
      className={cn('tabular-nums dark:scheme-dark', className)}
      aria-label={ariaLabel}
      aria-invalid={invalid || undefined}
      aria-describedby={ariaDescribedBy}
      onFocus={() => {
        setDraft(value);
        setFocused(true);
      }}
      onBlur={() => {
        setFocused(false);
        flushHalfTyped();
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') flushHalfTyped();
      }}
      onChange={(e) => {
        const raw = e.target.value;
        const next = WITH_SECONDS.test(raw) ? raw.slice(0, 5) : raw;
        setDraft(next);
        halfTyped.current = next === '' && e.target.validity.badInput;
        if (halfTyped.current) return;
        if (next === '' || COMPLETE_TIME.test(next)) onChange(next);
      }}
    />
  );
}

export interface EndTimeFieldProps extends TimeFieldProps {
  /** Start time ("HH:MM"), used to pick a sensible end when turning off "Until end of day". */
  start: string;
}

/**
 * End time that can also be "24:00" ("Until end of day"). When on, hides the time input so
 * "24:00" never shows as an empty field; turning it off fills one hour after `start` and focuses it.
 */
export function EndTimeField({
  start,
  value,
  onChange,
  stepMinutes,
  min,
  id,
  disabled,
  required,
  className,
  'aria-label': ariaLabel,
  'aria-invalid': ariaInvalid,
  'aria-describedby': ariaDescribedBy,
}: EndTimeFieldProps) {
  const endOfDay = value === '24:00';
  const generatedSwitchId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const pendingFocus = useRef(false);

  useEffect(() => {
    if (!endOfDay && pendingFocus.current) {
      pendingFocus.current = false;
      inputRef.current?.focus();
    }
  }, [endOfDay]);

  const switchId = endOfDay && id ? id : generatedSwitchId;

  const handleToggle = (on: boolean) => {
    if (on) {
      pendingFocus.current = false;
      onChange('24:00');
      return;
    }
    pendingFocus.current = true;
    onChange(defaultEndAfter(start, stepMinutes));
    if (id) {
      requestAnimationFrame(() => {
        if (pendingFocus.current) {
          pendingFocus.current = false;
          document.getElementById(id)?.focus();
        }
      });
    }
  };

  return (
    <div className={cn('space-y-1.5', endOfDay && 'flex min-h-9 items-center space-y-0', className)}>
      {!endOfDay && (
        <TimeField
          ref={inputRef}
          id={id}
          value={value}
          onChange={onChange}
          stepMinutes={stepMinutes}
          min={min}
          disabled={disabled}
          required={required}
          aria-label={ariaLabel}
          aria-invalid={ariaInvalid}
          aria-describedby={ariaDescribedBy}
        />
      )}
      <div className="flex min-w-0 items-center gap-2">
        <Switch
          id={switchId}
          size="sm"
          checked={endOfDay}
          disabled={disabled}
          aria-label={ariaLabel ? `${ariaLabel}: until end of day` : undefined}
          aria-describedby={endOfDay ? ariaDescribedBy : undefined}
          onCheckedChange={handleToggle}
        />
        <Label
          htmlFor={switchId}
          className={cn(
            'cursor-pointer text-xs leading-snug font-normal',
            endOfDay ? 'text-foreground' : 'text-muted-foreground',
            disabled && 'cursor-not-allowed opacity-50',
          )}
        >
          Until end of day
        </Label>
      </div>
    </div>
  );
}
