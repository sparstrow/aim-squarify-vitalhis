import { useEffect, type ReactNode } from 'react';
import { X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

/**
 * A details pane that sits beside a table and squeezes it (large screens), or slides over the page
 * (smaller screens). Esc closes it unless focus is in a field or a dialog is open.
 * Render it inside a flex row next to the table.
 */
export function SidePane(props: {
  label: string;
  icon: ReactNode;
  title: ReactNode;
  description?: ReactNode;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  /** The content scrolls and has its footer itself (a form). */
  fill?: boolean;
  className?: string;
}) {
  const { onClose } = props;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      const t = e.target as HTMLElement | null;
      if (t?.closest('input, textarea, select, [contenteditable], [role=dialog], [role=listbox], [role=menu]')) return;
      if (document.querySelector('[role=dialog][data-state=open]')) return;
      onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <aside
      aria-label={props.label}
      className={cn(
        'fixed inset-y-0 right-0 z-30 flex w-full flex-col border-l bg-card shadow-xl sm:max-w-sm',
        'animate-in fade-in-0 slide-in-from-right-8 duration-(--dur-base) ease-(--ease-decelerate)',
        'lg:static lg:z-auto lg:w-[22rem] lg:max-w-none lg:shrink-0 lg:rounded-xl lg:border lg:shadow-sm',
        props.className,
      )}
    >
      <header className="flex items-start gap-3 border-b p-4">
        <span className="flex size-9 shrink-0 items-center justify-center rounded-md bg-primary/10 text-primary [&>svg]:size-4" aria-hidden="true">
          {props.icon}
        </span>
        <div className="min-w-0 flex-1">
          <h2 className="truncate font-semibold">{props.title}</h2>
          {props.description && <p className="truncate text-sm text-muted-foreground">{props.description}</p>}
        </div>
        <Button variant="ghost" size="icon" className="-mt-1 -mr-1 size-8 shrink-0" onClick={onClose} aria-label="Close details">
          <X />
        </Button>
      </header>
      {/* Whatever scrolls in here is `relative`: a dropdown's hidden field would else hang out of it and make the whole page longer. */}
      <div className={props.fill ? 'flex min-h-0 flex-1 flex-col pt-4' : 'relative min-h-0 flex-1 overflow-y-auto p-4'}>{props.children}</div>
      {props.footer && <footer className="flex items-center justify-end gap-2 border-t p-3">{props.footer}</footer>}
    </aside>
  );
}
