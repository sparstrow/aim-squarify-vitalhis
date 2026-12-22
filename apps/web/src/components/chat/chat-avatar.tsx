import type { CSSProperties } from 'react';
import { Users } from 'lucide-react';
import { cn } from '@/lib/utils';

const initials = (name: string) =>
  name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() ?? '')
    .join('') || '?';

/** Hues far enough apart to tell people from each other, leaving out red (errors). */
const HUES = [236, 295, 340, 55, 95, 145, 180, 265];

/** A person's colour, the same everywhere they show up. Use with `chat-tone` and `chat-tone-bg`. */
export function personTone(name: string): CSSProperties {
  let h = 0;
  for (const c of name) h = (h * 31 + c.codePointAt(0)!) >>> 0;
  return { '--tone': HUES[h % HUES.length] } as CSSProperties;
}

export function ChatAvatar({ name, group = false, className }: { name: string; group?: boolean; className?: string }) {
  return (
    <span
      style={group ? undefined : personTone(name)}
      className={cn('flex size-10 shrink-0 items-center justify-center rounded-full text-sm font-medium', group ? 'bg-primary text-primary-foreground' : 'chat-tone chat-tone-bg', className)}
      aria-hidden="true"
    >
      {group ? <Users className="size-[45%]" /> : initials(name)}
    </span>
  );
}
