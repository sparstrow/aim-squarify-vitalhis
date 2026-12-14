import type { ReactNode } from 'react';
import { Link } from '@tanstack/react-router';
import { AlertCircle, Lock, SearchX } from 'lucide-react';
import { Button } from '@/components/ui/button';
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
      <EmptyState icon={<SearchX />} title="Page not found" action={<Button asChild variant="outline" size="sm"><Link to="/">Go home</Link></Button>}>
        The link may be old, or the page may have moved.
      </EmptyState>
    </div>
  );
}

export function PageHeader({ title, tabTitle, description, actions, help }: { title: string; /** Browser tab name, when the heading isn't one (e.g. a greeting). */ tabTitle?: string; description?: string; actions?: ReactNode; /** ⓘ after the title: what the page is and what it's for. */ help?: HelpEntry }) {
  useTabTitle(tabTitle ?? title);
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
