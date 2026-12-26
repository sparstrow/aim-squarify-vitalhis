import { useSyncExternalStore } from 'react';
import { HIDDEN_AMOUNT } from '@vitalhis/shared';

/**
 * Hide amounts: a display choice for the whole app, kept in this browser (every open tab follows),
 * so dollar values can be out of sight while a screen is shared. It protects nothing by itself:
 * who may see money is decided by the server (billing.read), which leaves the amounts out.
 *
 * Every dollar value on screen goes through <Money>, so nothing is missed.
 */
const KEY = 'vitalhis.amounts.hidden';
const listeners = new Set<() => void>();

const read = () => {
  try {
    return localStorage.getItem(KEY) === '1';
  } catch {
    return false;
  }
};
let hidden = read();

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

function apply(next: boolean) {
  hidden = next;
  for (const l of listeners) l();
}

// Another tab changed it (key is null when all of localStorage was cleared).
window.addEventListener('storage', (e) => {
  if (e.key === KEY || e.key === null) apply(read());
});

export function setAmountsHidden(next: boolean) {
  try {
    localStorage.setItem(KEY, next ? '1' : '0');
  } catch {
    // Storage can be off in a restricted browser: it still applies until the page is reloaded.
  }
  apply(next);
}

export const toggleAmountsHidden = () => setAmountsHidden(!hidden);

export const useAmountsHidden = () => useSyncExternalStore(subscribe, () => hidden);

function formatMoney(cents: number, currency: string | null): string {
  return new Intl.NumberFormat(undefined, { style: 'currency', currency: currency ?? 'CAD' }).format(cents / 100);
}

/** A dollar value, or dots while amounts are hidden. */
export function Money({ cents, currency = null }: { cents: number | null; currency?: string | null }) {
  const isHidden = useAmountsHidden();
  if (cents === null) return <>—</>;
  if (!isHidden) return <>{formatMoney(cents, currency)}</>;
  return (
    <span role="img" aria-label="Amount hidden" title="Amounts are hidden">
      {HIDDEN_AMOUNT}
    </span>
  );
}
