import { useState } from 'react';
import { useBlocker } from '@tanstack/react-router';
import { Loader2 } from 'lucide-react';
import { NAME_RULE_LIST_MAX, NAME_RULE_WORD_MAX, normName } from '@vitalhis/shared';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';

/**
 * Settings that are edited first and saved with a button, because a slip of the keyboard here changes
 * what families are billed. Fields report every keystroke: a value, or null while it can't be saved.
 */

/** Asks before leaving the page with unsaved changes. Signing out is never held back. */
export function useLeaveGuard(dirty: boolean) {
  useBlocker({
    shouldBlockFn: ({ next }) => next.pathname !== '/login' && !window.confirm('Discard your unsaved changes?'),
    enableBeforeUnload: dirty,
    disabled: !dirty,
  });
}

export interface SettingsDraft<T> {
  /** The saved settings with the edits on top. */
  value: T;
  dirty: boolean;
  /** Something typed can't be saved. */
  invalid: boolean;
  /** `key` for whatever holds the fields: they start again from `value` when it changes. */
  epoch: number;
  /** An edit from the field `id`; null while what's typed can't be saved. */
  put: (id: string, next: Partial<T> | null) => void;
  /** The same for a field that holds one whole setting. */
  edit: <K extends keyof T & string>(key: K) => (v: T[K] | null) => void;
  /** Replaces values from outside the fields (e.g. Restore defaults). */
  replace: (next: Partial<T>) => void;
  /** Back to what's saved. Also after saving. */
  clear: () => void;
}

export function useSettingsDraft<T extends object>(saved: T): SettingsDraft<T> {
  const savedKey = JSON.stringify(saved);
  const [shown, setShown] = useState(savedKey);
  // Only what was edited, so a change someone else saves meanwhile isn't undone.
  const [patch, setPatch] = useState<Partial<T>>({});
  const [bad, setBad] = useState<ReadonlySet<string>>(new Set());
  const [epoch, setEpoch] = useState(0);
  const value = { ...saved, ...patch };
  const dirty = bad.size > 0 || JSON.stringify(value) !== savedKey;
  const clear = () => {
    setPatch({});
    setBad(new Set());
    setEpoch((n) => n + 1);
  };
  if (savedKey !== shown) {
    setShown(savedKey);
    if (!dirty) clear();
  }
  useLeaveGuard(dirty);
  const put: SettingsDraft<T>['put'] = (id, next) => {
    setBad((cur) => {
      if (cur.has(id) === (next === null)) return cur;
      const all = new Set(cur);
      if (next === null) all.add(id);
      else all.delete(id);
      return all;
    });
    if (next) setPatch((cur) => ({ ...cur, ...next }));
  };
  return {
    value,
    dirty,
    invalid: bad.size > 0,
    epoch,
    put,
    edit: (key) => (v) => put(key, v === null ? null : ({ [key]: v } as unknown as Partial<T>)),
    replace: (next) => {
      setPatch((cur) => ({ ...cur, ...next }));
      setBad(new Set());
      setEpoch((n) => n + 1);
    },
    clear,
  };
}

/** Cancel and Save changes, for the bar that stays in view. Nothing until something is edited. */
export function DraftButtons<T>({ draft, saving, onSave }: { draft: SettingsDraft<T>; saving: boolean; onSave: () => void }) {
  if (!draft.dirty) return null;
  return (
    <div className="flex shrink-0 items-center gap-2">
      <span className={draft.invalid ? 'text-xs text-destructive max-md:sr-only' : 'text-xs text-muted-foreground max-lg:sr-only'} role="status">
        {draft.invalid ? 'Check what’s in red' : 'Not saved yet'}
      </span>
      <Button variant="outline" size="sm" disabled={saving} onClick={draft.clear}>
        Cancel
      </Button>
      <Button size="sm" disabled={saving || draft.invalid} onClick={onSave}>
        {saving && <Loader2 className="animate-spin" aria-hidden="true" />}
        Save changes
      </Button>
    </div>
  );
}

/** One name. */
export function TextField({ id, value, disabled, maxLength, onEdit }: { id: string; value: string; disabled: boolean; maxLength: number; onEdit: (v: string | null) => void }) {
  const [text, setText] = useState(value);
  const ok = (t: string) => normName(t) !== '' && t.trim().length <= maxLength;
  return (
    <Input
      id={id}
      value={text}
      maxLength={maxLength}
      disabled={disabled}
      aria-invalid={!ok(text)}
      onChange={(e) => {
        setText(e.target.value);
        onEdit(ok(e.target.value) ? e.target.value.trim() : null);
      }}
    />
  );
}

const splitList = (text: string) =>
  text
    .split(/[\n,]/)
    .map((w) => w.trim())
    .filter(Boolean);
const listOk = (items: string[]) => items.length <= NAME_RULE_LIST_MAX && items.every((w) => w.length <= NAME_RULE_WORD_MAX && normName(w) !== '');

/** A list of names. `lines`: one per line, for long names; otherwise separated by commas. */
export function ListField({ id, ariaLabel, value, disabled, lines, onEdit }: { id: string; ariaLabel?: string; value: readonly string[]; disabled: boolean; lines?: boolean; onEdit: (v: string[] | null) => void }) {
  const [text, setText] = useState(value.join(lines ? '\n' : ', '));
  const props = {
    id,
    'aria-label': ariaLabel,
    value: text,
    placeholder: 'None',
    disabled,
    'aria-invalid': !listOk(splitList(text)),
    onChange: (e: { target: { value: string } }) => {
      setText(e.target.value);
      const items = splitList(e.target.value);
      onEdit(listOk(items) ? items : null);
    },
  };
  return lines ? <Textarea {...props} rows={2} className="field-sizing-content min-h-9" /> : <Input {...props} />;
}

/** A whole number. */
export function NumberField({ id, value, min, max, disabled, onEdit }: { id: string; value: number; min: number; max: number; disabled: boolean; onEdit: (n: number | null) => void }) {
  const [text, setText] = useState(String(value));
  const read = (t: string) => {
    const n = Number(t);
    return t.trim() !== '' && Number.isInteger(n) && n >= min && n <= max ? n : null;
  };
  return (
    <Input
      id={id}
      type="number"
      min={min}
      max={max}
      className="w-24 @max-md:w-full"
      value={text}
      disabled={disabled}
      aria-invalid={read(text) === null}
      onChange={(e) => {
        setText(e.target.value);
        onEdit(read(e.target.value));
      }}
    />
  );
}
