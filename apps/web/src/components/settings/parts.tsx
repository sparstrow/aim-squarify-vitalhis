import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { Card, CardAction, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { HelpTarget } from '@/components/help/help-target';
import type { HelpEntry } from '@/components/help/types';
import { cn } from '@/lib/utils';
import { useLeaveGuard } from './draft';

/**
 * The pieces every settings page is built from: a bar that jumps to a section, sections of compact
 * settings two to a row, and cards in two columns. They go by the page's own width (a container
 * query), so everything is one column on a phone.
 */

/** The page's body. Its width decides between one and two columns. */
export function SettingsBody({ children }: { children: ReactNode }) {
  return <div className="@container/settings space-y-3.5">{children}</div>;
}

export interface JumpSection {
  id: string;
  label: string;
}

const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Links to the page's sections, always in view. The one being read is highlighted. `end`: buttons that stay in view too. */
export function JumpBar({ sections, end }: { sections: readonly JumpSection[]; end?: ReactNode }) {
  const bar = useRef<HTMLDivElement>(null);
  const picked = useRef<{ id: string; at: number } | null>(null);
  const [active, setActive] = useState(sections[0]?.id);
  const ids = sections.map((s) => s.id).join();

  useEffect(() => {
    const main = bar.current?.closest('main');
    if (!main) return;
    const look = () => {
      // Just clicked: a short last section can't reach the top, so it stays the one picked.
      if (picked.current && Date.now() - picked.current.at < 1000) return setActive(picked.current.id);
      // Reached once it's where a jump puts it (its scroll margin), give or take.
      const top = main.getBoundingClientRect().top + 8;
      const passed = ids.split(',').filter((id) => {
        const el = document.getElementById(id);
        return !!el && el.getBoundingClientRect().top <= top + parseFloat(getComputedStyle(el).scrollMarginTop);
      });
      setActive(passed.at(-1) ?? ids.split(',')[0]);
    };
    // Capture: also when a table scrolls in its own box.
    main.addEventListener('scroll', look, { passive: true, capture: true });
    return () => main.removeEventListener('scroll', look, { capture: true });
  }, [ids]);

  // On a narrow screen the bar scrolls sideways: keep the highlighted link in it.
  useEffect(() => {
    const row = bar.current?.querySelector('[data-jump-row]');
    const link = row?.querySelector<HTMLElement>('[aria-current]');
    if (row && link) row.scrollTo({ left: link.offsetLeft - row.clientWidth / 2 + link.offsetWidth / 2, behavior: reducedMotion() ? 'auto' : 'smooth' });
  }, [active]);

  const jump = (id: string) => {
    const section = document.getElementById(id);
    if (!section) return;
    picked.current = { id, at: Date.now() };
    setActive(id);
    const behavior = reducedMotion() ? 'auto' : 'smooth';
    const box = section.closest('[data-slot=table-container]');
    if (box && getComputedStyle(box).overflowY !== 'visible') {
      // A row of a table that scrolls by itself: under its headings, and the table under this bar.
      box.scrollTo({ top: section.offsetTop - (box.querySelector('thead')?.offsetHeight ?? 0), behavior });
      box.scrollIntoView({ block: 'start', behavior });
    } else section.scrollIntoView({ block: 'start', behavior });
    // The next Tab goes on from the section, not from this bar.
    section.focus({ preventScroll: true });
  };

  return (
    <div ref={bar} className="sticky top-0 z-20 -mx-3 flex min-h-11 items-center gap-2 border-b bg-background px-3 py-1.5 md:-mx-5 md:px-5">
      <nav aria-label="Sections on this page" className="flex min-w-0 flex-1 items-center gap-2">
        <span className="shrink-0 text-xs text-muted-foreground max-md:sr-only">Jump to</span>
        {sections.length > MAX_LINKS ? (
          <Select value={active} onValueChange={jump}>
            <SelectTrigger size="sm" className="w-56 max-w-full" aria-label="Jump to a section">
              <SelectValue />
            </SelectTrigger>
            <SelectContent onCloseAutoFocus={(e) => e.preventDefault()}>
              {sections.map((s) => (
                <SelectItem key={s.id} value={s.id}>
                  {s.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        ) : (
        <div data-jump-row className="relative flex min-w-0 gap-1.5 overflow-x-auto [scrollbar-width:none]">
          {sections.map((s) => (
            <button
              key={s.id}
              type="button"
              onClick={() => jump(s.id)}
              aria-current={active === s.id ? 'true' : undefined}
              className="h-7 shrink-0 rounded-md border px-2.5 text-xs font-medium whitespace-nowrap outline-none transition-colors duration-(--dur-fast) hover:bg-accent focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:ring-inset aria-[current]:border-primary/40 aria-[current]:bg-primary/15 aria-[current]:text-sky-800 max-md:h-9 dark:aria-[current]:bg-primary/25 dark:aria-[current]:text-sky-300"
            >
              {s.label}
            </button>
          ))}
        </div>
        )}
      </nav>
      {end}
    </div>
  );
}

/** With more sections than this, a list to pick from instead of a row of links. */
const MAX_LINKS = 8;

const ANCHOR = 'scroll-mt-14 outline-none';

/** A titled part of the page. Its settings go in a `SettingGrid`, or anything else as is. */
export function SettingsSection({ id, title, help, children }: { id: string; title: string; help: HelpEntry; children: ReactNode }) {
  return (
    <section id={id} tabIndex={-1} aria-labelledby={`${id}-title`} className={cn(ANCHOR, 'space-y-2')}>
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
        <HelpTarget help={help}>
          <h2 id={`${id}-title`} className="text-base font-semibold">
            {title}
          </h2>
        </HelpTarget>
      </div>
      {children}
    </section>
  );
}

export function SettingGrid({ children }: { children: ReactNode }) {
  return <div className="grid gap-2 @3xl/settings:grid-cols-2">{children}</div>;
}

/** One setting: its name on the left (what it does is in its ⓘ, not under it), its control on the right. `note` is for what is true right now, such as a problem to fix. */
export function SettingRow({ id, label, help, helpCurrent, note, wide, children }: { id: string; label: string; help: HelpEntry; helpCurrent?: string; note?: ReactNode; /** The full width of the page. */ wide?: boolean; children: ReactNode }) {
  return (
    <div className={cn('flex items-center justify-between gap-3 rounded-lg border bg-card px-3 py-2', wide && '@3xl/settings:col-span-2')}>
      <div className="min-w-0 space-y-0.5">
        <HelpTarget help={help} current={helpCurrent}>
          <Label htmlFor={id}>{label}</Label>
        </HelpTarget>
        {note}
      </div>
      <div className="shrink-0">{children}</div>
    </div>
  );
}

/** An on/off clinic setting, saved at once. */
export function SwitchSetting({ id, label, help, on, disabled, onChange }: { id: string; label: string; help: HelpEntry; on: boolean; disabled: boolean; onChange: (on: boolean) => void }) {
  return (
    <SettingRow id={id} label={label} help={help}>
      <Switch id={id} checked={on} disabled={disabled} onCheckedChange={onChange} />
    </SettingRow>
  );
}

/** A whole-number clinic setting, saved with the Save button that shows once it's changed (or Enter). Cancel or Esc puts it back. */
export function NumberSetting({ id, label, help, min, max, value, disabled, onSave }: { id: string; label: string; help: HelpEntry; min: number; max: number; value: number; disabled: boolean; onSave: (n: number) => void }) {
  const [text, setText] = useState(String(value));
  const [shown, setShown] = useState(value);
  if (value !== shown) {
    setShown(value);
    setText(String(value));
  }
  const n = Number(text);
  const valid = text.trim() !== '' && Number.isInteger(n) && n >= min && n <= max;
  const changed = text !== String(value);
  const cancel = () => setText(String(value));
  useLeaveGuard(changed);
  return (
    <SettingRow id={id} label={label} help={help}>
      <div className="flex items-center gap-1.5">
      {changed && (
        <>
          <Button variant="outline" size="sm" disabled={disabled} onClick={cancel}>
            Cancel
          </Button>
          <Button size="sm" disabled={disabled || !valid} onClick={() => onSave(n)}>
            Save
          </Button>
        </>
      )}
      <Input
        id={id}
        type="number"
        min={min}
        max={max}
        className="h-8 w-18"
        value={text}
        disabled={disabled}
        aria-invalid={!valid}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && valid && changed) onSave(n);
          if (e.key === 'Escape') cancel();
        }}
      />
      </div>
    </SettingRow>
  );
}

/** Two columns of cards, or one after the other where there's no room. */
export function SettingsColumns({ children }: { children: [ReactNode, ReactNode] }) {
  return (
    <div className="grid items-start gap-3 @4xl/settings:grid-cols-2">
      <div className="min-w-0 space-y-3">{children[0]}</div>
      <div className="min-w-0 space-y-3">{children[1]}</div>
    </div>
  );
}

/** A card of settings that belong together. */
export function SettingsCard({ id, title, help, action, children, className }: { id: string; title: string; help: HelpEntry; action?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <Card id={id} tabIndex={-1} className={cn(ANCHOR, 'gap-3 rounded-lg py-3.5 shadow-none', className)}>
      <CardHeader className="gap-1 px-4">
        <CardTitle>
          <HelpTarget help={help}>{title}</HelpTarget>
        </CardTitle>
        {action && <CardAction>{action}</CardAction>}
      </CardHeader>
      <CardContent className="space-y-3.5 px-4">{children}</CardContent>
    </Card>
  );
}
