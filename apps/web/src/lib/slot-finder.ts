/**
 * What to fill the Slot Finder with when another page opens it (a calendar slot, a client short of
 * their goal). Kept in memory only, never in the URL, as it can name a client.
 */
export interface SlotFinderPrefill {
  date?: string;
  start?: string;
  end?: string;
  clientId?: string;
}

let pending: SlotFinderPrefill | null = null;

export function setSlotFinderPrefill(p: SlotFinderPrefill) {
  pending = p;
}

/** Read once: the page takes it when it opens. */
export function takeSlotFinderPrefill(): SlotFinderPrefill | null {
  const p = pending;
  pending = null;
  return p;
}
