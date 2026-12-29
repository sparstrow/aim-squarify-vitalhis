/**
 * Single source of truth for every keyboard shortcut in VitalHIS.
 * The `?` shortcuts dialog renders directly from `SHORTCUT_GROUPS`, so adding a
 * shortcut anywhere means registering it here in the same change.
 */

export interface ShortcutItem {
  keys: string[];
  alt?: string[];
  desc: string;
  note?: string;
}

export interface ShortcutGroup {
  scope: string;
  /** Route path prefixes where this scope is highlighted as "This page". */
  routes?: string[];
  items: ShortcutItem[];
}

export const SHORTCUT_GROUPS: ShortcutGroup[] = [
  {
    scope: 'Global',
    items: [
      { keys: ['⌘', 'K'], alt: ['Ctrl', 'K'], desc: 'Open command palette — jump to any page or action' },
      { keys: ['?'], desc: 'Open this keyboard shortcuts reference' },
      { keys: ['Shift', 'D'], desc: 'Toggle light / dark theme' },
      { keys: ['Shift', 'H'], desc: 'Hide or show amounts', note: 'If you can see dollar values' },
      { keys: ['⌘', 'B'], alt: ['Ctrl', 'B'], desc: 'Collapse or expand the sidebar' },
      { keys: ['Esc'], desc: 'Close the open dialog, sheet, menu, or panel' },
    ],
  },
  {
    scope: 'Calendar',
    routes: ['/calendar'],
    items: [
      { keys: ['T'], desc: 'Go to today' },
      { keys: ['←'], alt: ['→'], desc: 'Previous or next day, week or month' },
      { keys: ['/'], desc: 'Focus the search box' },
      { keys: ['F'], desc: 'Open the Filter menu' },
      { keys: ['Shift', 'F'], desc: 'Open the Advanced filter' },
      { keys: ['V'], desc: 'Open the Views menu' },
      { keys: ['D'], desc: 'Day view', note: 'Client view opens the Schedule' },
      { keys: ['W'], desc: 'Week view' },
      { keys: ['M'], desc: 'Month view', note: 'Opens the Schedule' },
      { keys: ['A'], desc: 'Agenda view', note: 'Opens the Schedule' },
      { keys: ['Esc'], desc: 'Close the appointment details, or cancel a drag' },
    ],
  },
  {
    scope: 'Tables',
    routes: ['/appointments', '/standing-sessions', '/clients', '/services', '/staff'],
    items: [
      { keys: ['/'], desc: 'Focus the search box' },
      { keys: ['J'], alt: ['↓'], desc: 'Move focus to the next row' },
      { keys: ['K'], alt: ['↑'], desc: 'Move focus to the previous row' },
      { keys: ['Enter'], desc: 'Open the focused row', note: 'Appointments, Weekly recurring sessions & Clients' },
      { keys: ['X'], desc: 'Select or deselect the focused row', note: 'Appointments, Weekly recurring sessions, Clients, Services & Staff (edit permission)' },
      { keys: ['Shift', 'X'], desc: 'Select or deselect all rows on the page', note: 'Appointments, Weekly recurring sessions, Clients, Services & Staff (edit permission)' },
      { keys: ['Esc'], desc: 'Clear row selection and focus' },
      { keys: ['E'], desc: 'Edit the focused appointment', note: 'Appointments — edit permission required' },
      { keys: ['E'], desc: 'Edit the focused recurring session', note: 'Weekly recurring sessions' },
      { keys: ['E'], desc: 'Edit the selected clients together', note: 'Clients — edit permission required' },
      { keys: ['E'], desc: 'Jump to the bulk actions for the selected staff', note: 'Staff — edit permission required' },
      { keys: ['Delete'], desc: 'Delete selected rows', note: 'Appointments (delete permission) & Recurring sessions; opens a confirmation' },
      { keys: ['F'], desc: 'Open the Filter menu' },
      { keys: ['Shift', 'F'], desc: 'Open the Advanced filter sheet' },
      { keys: ['G'], desc: 'Open the Group by menu' },
      { keys: ['V'], desc: 'Open the Views menu' },
      { keys: ['['], alt: [']'], desc: 'Switch to previous or next status tab' },
      { keys: ['Alt', '←'], alt: ['Alt', '→'], desc: 'Go to previous or next page', note: 'Appointments, Weekly recurring sessions & Clients' },
    ],
  },
];

export const OPEN_SHORTCUTS_EVENT = 'vitalhis:open-shortcuts';
export const OPEN_COMMAND_EVENT = 'vitalhis:open-command';
export const TOGGLE_SIDEBAR_EVENT = 'vitalhis:toggle-sidebar';

export function openShortcutsDialog() {
  window.dispatchEvent(new CustomEvent(OPEN_SHORTCUTS_EVENT));
}

export function openCommandPalette() {
  window.dispatchEvent(new CustomEvent(OPEN_COMMAND_EVENT));
}

export function toggleSidebarEvent() {
  window.dispatchEvent(new CustomEvent(TOGGLE_SIDEBAR_EVENT));
}

/** True when focus is inside a text-entry control where single-key shortcuts must not fire. */
export function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  const tag = target.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  const role = target.getAttribute('role');
  if (role === 'textbox' || role === 'combobox' || role === 'searchbox') return true;
  return !!target.closest('[contenteditable="true"], [cmdk-input]');
}

/** True when any Radix dialog, sheet, popover, dropdown menu, or select listbox is open. */
export function hasOpenOverlay(): boolean {
  return !!document.querySelector(
    [
      '[role="dialog"][data-state="open"]',
      '[role="alertdialog"][data-state="open"]',
      '[data-slot="popover-content"][data-state="open"]',
      '[data-slot="dropdown-menu-content"][data-state="open"]',
      '[data-slot="select-content"][data-state="open"]',
      '[role="menu"][data-state="open"]',
      '[role="listbox"][data-state="open"]',
    ].join(','),
  );
}
