import { cn } from '@/lib/utils';

export function LogoMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 40 40" fill="none" aria-hidden="true" className={cn('size-8', className)}>
      <rect width="40" height="40" rx="8" className="fill-primary/10" />
      <path
        d="M5 20 H11 L13 16.5 L15 20 H17.5 L19 24 L21 7 L23 28.5 L25 20 H27.5 L29.5 16 L31.5 20 H35"
        className="stroke-primary"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function Logo() {
  return (
    <span className="flex items-center gap-2 font-semibold tracking-tight">
      <LogoMark className="size-7" />
      VitalHIS
    </span>
  );
}
