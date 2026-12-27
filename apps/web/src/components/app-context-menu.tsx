import { createContext, Fragment, useCallback, useContext, useRef, useState, type ComponentProps, type MouseEvent } from 'react';
import { ArrowLeft, ArrowRight, Keyboard, RotateCw, Search, type LucideIcon } from 'lucide-react';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuShortcut, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { openCommandPalette, openShortcutsDialog } from '@/lib/shortcuts';

/**
 * The app's own right-click menu. Anything can offer its actions with `useAppMenu()`; everywhere else
 * it has the general ones. The browser's menu stays where it is needed: text fields, selected text,
 * links and pictures (copy, paste, spelling, open in a new tab), pop-ups, and with Shift held.
 */
export interface AppMenuItem {
  label: string;
  icon: LucideIcon;
  onSelect: () => void;
  shortcut?: string;
  disabled?: boolean;
  destructive?: boolean;
}
/** Groups are separated by a line; empty ones are left out. */
export interface AppMenu {
  title?: string;
  groups: AppMenuItem[][];
  /** Add the general actions under these. */
  general?: boolean;
}
type OpenMenu = (e: MouseEvent, menu: AppMenu) => void;

const GENERAL: AppMenuItem[][] = [
  [
    { label: 'Back', icon: ArrowLeft, onSelect: () => window.history.back() },
    { label: 'Forward', icon: ArrowRight, onSelect: () => window.history.forward() },
    { label: 'Reload', icon: RotateCw, onSelect: () => window.location.reload() },
  ],
  [
    { label: 'Search', icon: Search, onSelect: openCommandPalette, shortcut: 'Ctrl K' },
    { label: 'Keyboard shortcuts', icon: Keyboard, onSelect: openShortcutsDialog, shortcut: '?' },
  ],
];
const BROWSER_MENU = 'input, textarea, select, a[href], img, video, [contenteditable="true"], [role="dialog"]';

const MenuContext = createContext<OpenMenu>(() => {});
/** Opens the menu at the pointer: `onContextMenu={(e) => openMenu(e, { groups: [...] })}`. */
export const useAppMenu = () => useContext(MenuContext);

/** The app's outer box, with the right-click menu for everything in it. */
export function AppContextMenu({ children, ...props }: ComponentProps<'div'>) {
  const [menu, setMenu] = useState<(AppMenu & { x: number; y: number; n: number }) | null>(null);
  const [open, setOpen] = useState(false);
  const from = useRef<HTMLElement | null>(null);
  const isOpen = useRef(false);
  isOpen.current = open;

  const openMenu = useCallback<OpenMenu>((e, m) => {
    if (e.shiftKey) return;
    e.preventDefault();
    from.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    // The keyboard's menu key gives no useful point: open it at the element instead.
    const box = e.clientX || e.clientY ? null : e.currentTarget.getBoundingClientRect();
    setMenu((was) => ({ ...m, x: box ? box.left + 8 : e.clientX, y: box ? box.top + 8 : e.clientY, n: (was?.n ?? 0) + 1 }));
    setOpen(true);
  }, []);

  const onContextMenu = (e: MouseEvent<HTMLDivElement>) => {
    if (e.defaultPrevented || !(e.target instanceof Element) || !e.currentTarget.contains(e.target)) return;
    if (e.target.closest(BROWSER_MENU) || (e.nativeEvent as globalThis.PointerEvent).pointerType === 'touch') return;
    const selection = window.getSelection();
    if (selection && !selection.isCollapsed && selection.containsNode(e.target, true)) return;
    openMenu(e, { groups: [], general: true });
  };

  const groups = [...(menu?.groups ?? []), ...(menu?.general ? GENERAL : [])].filter((g) => g.length);
  return (
    <MenuContext.Provider value={openMenu}>
      <div {...props} onContextMenu={onContextMenu}>
        {children}
        {menu && (
          // Not modal, so a right-click somewhere else moves the menu there.
          <DropdownMenu key={menu.n} open={open} onOpenChange={setOpen} modal={false}>
            <DropdownMenuTrigger asChild>
              <span className="pointer-events-none fixed size-0" style={{ left: menu.x, top: menu.y }} aria-hidden="true" />
            </DropdownMenuTrigger>
            <DropdownMenuContent
              align="start"
              sideOffset={2}
              className="w-auto max-w-80 min-w-52"
              aria-label={menu.title ?? 'Actions'}
              onContextMenu={(e) => e.preventDefault()}
              onCloseAutoFocus={(e) => {
                e.preventDefault();
                // One that makes way for the next leaves the focus alone: taking it would close that one.
                if (!isOpen.current && from.current?.isConnected) from.current.focus({ preventScroll: true });
              }}
            >
              {menu.title && <DropdownMenuLabel className="truncate text-xs font-normal text-muted-foreground">{menu.title}</DropdownMenuLabel>}
              {groups.map((g, i) => (
                <Fragment key={i}>
                  {i > 0 && <DropdownMenuSeparator />}
                  {g.map(({ label, icon: Icon, onSelect, shortcut, disabled, destructive }) => (
                    <DropdownMenuItem key={label} disabled={disabled} variant={destructive ? 'destructive' : 'default'} onSelect={onSelect}>
                      <Icon aria-hidden="true" />
                      <span className="truncate">{label}</span>
                      {shortcut && <DropdownMenuShortcut>{shortcut}</DropdownMenuShortcut>}
                    </DropdownMenuItem>
                  ))}
                </Fragment>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>
    </MenuContext.Provider>
  );
}
