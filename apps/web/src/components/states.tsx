import type { ReactNode } from 'react';
import { Link } from '@tanstack/react-router';
import { AlertCircle, Lock, SearchX } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useTopBarHelp } from '@/lib/top-bar-help';
import { usePhone } from '@/lib/use-media';
import { HelpTarget } from '@/components/help/help-target';
import type { HelpEntry } from '@/components/help/types';
import { useTabTitle } from '@/lib/tab-title';

export function EmptyState({ icon, title, children, action }: { icon?: ReactNode; title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center gap-3 rounded-xl border border-dashed px-6 py-14 text-center">
      {icon && <div className="text-muted-foreground [&_svg]:size-8">{icon}</div>}
      <div className="space-y-1">
        <h2 className="font-medium">{title}</h2>
        {children && <p className="max-w-md text-sm text-muted-foreground">{children}</p>}
      </div>
      {action}
    </div>
  );
}

export function ErrorState({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <EmptyState icon={<AlertCircle />} title="Couldn’t load this" action={onRetry && <Button variant="outline" size="sm" onClick={onRetry}>Try again</Button>}>
      {message}
    </EmptyState>
  );
}

export function NoAccess() {
  return (
    <EmptyState icon={<Lock />} title="You don’t have access to this page">
      Ask an owner or admin if you need it.
    </EmptyState>
  );
}

export function NotFound() {
  useTabTitle('Page not found');
  return (
    <div className="p-6">
      <EmptyState icon={<SearchX />} title="Page not found" action={<Button asChild variant="outline" size="sm"><Link to="/">Go to the start</Link></Button>}>
        The link may be old, or the page may have moved.
      </EmptyState>
    </div>
  );
}

export function PageHeader({ title, tabTitle, description, actions, help, back, compact, inToolbar }: { title: string; /** Browser tab name, when the heading isn't one (e.g. a greeting). */ tabTitle?: string; description?: string; actions?: ReactNode; /** ⓘ after the title: what the page is and what it's for. */ help?: HelpEntry; /** One record's page: a back button, with everything in one row. */ back?: ReactNode; /** The title and description in one row, on pages that need the height. */ compact?: boolean; /** First item of a wrapping toolbar: beside the tools on a laptop, a row of its own on a phone or a very wide screen. `row`: first in a `ToolRow`, with the actions at its end; the name and ⓘ are in the top bar, except on a phone. */ inToolbar?: boolean | 'row' }) {
  useTabTitle(tabTitle ?? title);
  const phone = usePhone();
  useTopBarHelp(inToolbar === 'row' ? help : undefined);
  if (inToolbar === 'row') {
    return (
      <div className="flex min-h-8 flex-wrap items-center gap-x-3 gap-y-2 max-md:w-full md:contents">
        {/* From `md` up the top bar shows the name and the ⓘ. */}
        <h1 className="text-lg leading-tight font-semibold tracking-tight whitespace-nowrap md:sr-only">{help && phone ? <HelpTarget help={help}>{title}</HelpTarget> : title}</h1>
        {actions && <div className="ml-auto flex shrink-0 items-center gap-2 md:order-last md:ml-0">{actions}</div>}
      </div>
    );
  }
  if (inToolbar)
    return (
      <div className="flex min-h-8 items-center gap-3 max-md:w-full md:mr-1 min-[1800px]:w-full">
        <h1 className="text-lg leading-tight font-semibold tracking-tight">{help ? <HelpTarget help={help}>{title}</HelpTarget> : title}</h1>
        {/* Always beside the title, so it never drops to a row of its own under the tools. */}
        {actions && <div className="ml-auto flex shrink-0 items-center gap-2">{actions}</div>}
      </div>
    );
  if (back || compact)
    return (
      <div className="flex min-h-9 flex-wrap items-center gap-x-3 gap-y-2">
        {back}
        <h1 className="min-w-0 text-lg leading-tight font-semibold tracking-tight">{help ? <HelpTarget help={help}>{title}</HelpTarget> : title}</h1>
        {description && <p className="min-w-0 text-xs text-muted-foreground">{description}</p>}
        {actions && <div className="ml-auto flex flex-wrap items-center gap-2">{actions}</div>}
      </div>
    );
  return (
    <div className="flex flex-wrap items-end justify-between gap-3">
      <div className="space-y-1">
        <h1 className="text-2xl font-semibold tracking-tight">{help ? <HelpTarget help={help}>{title}</HelpTarget> : title}</h1>
        {description && <p className="text-sm text-muted-foreground">{description}</p>}
      </div>
      {actions}
    </div>
  );
}
