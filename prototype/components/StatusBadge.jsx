// StatusBadge — status indicator pill used across appointments, invoices, and clients.
// Maps each status key to its semantic color token pair from the VitalHIS design system.
// Exported as a proper DS component so consuming projects can import it from the bundle.

const STATUS_STYLES = {
  confirmed: { bg: 'var(--status-info-subtle)',    fg: 'var(--status-info)',    dot: 'var(--status-info)' },
  active:    { bg: 'var(--status-success-subtle)', fg: 'var(--status-success)', dot: 'var(--status-success)' },
  completed: { bg: 'var(--status-success-subtle)', fg: 'var(--status-success)', dot: 'var(--status-success)' },
  pending:   { bg: 'var(--status-warning-subtle)', fg: 'var(--status-warning)', dot: 'var(--status-warning)' },
  cancelled: { bg: 'var(--status-error-subtle)',   fg: 'var(--status-error)',   dot: 'var(--status-error)' },
  draft:     { bg: 'var(--status-neutral-subtle)', fg: 'var(--status-neutral)', dot: 'var(--status-neutral)' },
  overdue:   { bg: 'var(--status-error-subtle)',   fg: 'var(--status-error)',   dot: 'var(--status-error)' },
  paid:      { bg: 'var(--status-success-subtle)', fg: 'var(--status-success)', dot: 'var(--status-success)' },
  sent:      { bg: 'var(--status-info-subtle)',    fg: 'var(--status-info)',    dot: 'var(--status-info)' },
};

export function StatusBadge({ status, label, size = 'md' }) {
  const s = STATUS_STYLES[status] || STATUS_STYLES.draft;
  const text = label ?? (status.charAt(0).toUpperCase() + status.slice(1));
  return (
    <span style={{
      display: 'inline-flex', alignItems: 'center', gap: 5,
      padding: size === 'sm' ? '2px 7px' : '3px 9px',
      borderRadius: 9999,
      background: s.bg, color: s.fg,
      fontSize: size === 'sm' ? 11 : 12, fontWeight: 500,
      lineHeight: 1, whiteSpace: 'nowrap',
    }}>
      <span style={{
        width: 6, height: 6, borderRadius: '50%',
        background: s.dot, flexShrink: 0,
      }} />
      {text}
    </span>
  );
}
