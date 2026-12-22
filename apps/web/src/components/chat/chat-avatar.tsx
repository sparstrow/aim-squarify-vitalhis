import { Users } from 'lucide-react';
import { cn } from '@/lib/utils';

const initials = (name: string) =>
  name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() ?? '')
    .join('') || '?';

export function ChatAvatar({ name, group = false, className }: { name: string; group?: boolean; className?: string }) {
  return (
    <span
      className={cn(
        'flex size-10 shrink-0 items-center justify-center rounded-full text-sm font-medium',
        group ? 'bg-primary text-primary-foreground' : 'bg-primary/10 text-primary',
        className,
      )}
      aria-hidden="true"
    >
      {group ? <Users className="size-[45%]" /> : initials(name)}
    </span>
  );
}
