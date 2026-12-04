// Card — the VitalHIS standard entity-card container (shadcn `rounded-xl` +
// `border` + `shadow-sm` idiom). This is the DS default for any grid of
// clickable record summaries (staff, services, discounts, rate plans,
// client segments, roles, …) — never hand-roll a plain non-interactive
// <button> card. Card owns hover elevation and exposes `hover` to children
// (render-prop) so a sibling CardActions can hover-reveal Edit/Delete.
const { useState } = React;

const useCardHover = () => {
  const [hover, setHover] = useState(false);
  return [hover, { onMouseEnter: () => setHover(true), onMouseLeave: () => setHover(false) }];
};

export function Card({ children, onClick, style, contentStyle }) {
  const [hover, hoverProps] = useCardHover();
  const Tag = onClick ? 'button' : 'div';
  return (
    <Tag
      {...hoverProps}
      onClick={onClick}
      style={{
        display: 'flex', flexDirection: 'column', gap: 12, textAlign: 'left', width: '100%',
        fontFamily: 'var(--font-ui)', background: 'var(--card)', color: 'var(--card-foreground)',
        border: '1px solid var(--border)', borderRadius: 'var(--radius-xl)', padding: 18,
        cursor: onClick ? 'pointer' : 'default',
        boxShadow: hover ? 'var(--shadow-md)' : 'var(--shadow-sm)',
        transform: onClick && hover ? 'translateY(-2px)' : 'translateY(0)',
        transition: 'box-shadow var(--dur-fast, 120ms) var(--ease-standard, ease), transform var(--dur-fast, 120ms) var(--ease-standard, ease)',
        ...contentStyle, ...style,
      }}
    >
      {typeof children === 'function' ? children({ hover }) : children}
    </Tag>
  );
}

export function CardHeader({ children, style }) {
  return <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 10, ...style }}>{children}</div>;
}

export function CardTitle({ children, style }) {
  return <div style={{ fontSize: 14.5, fontWeight: 600, color: 'var(--card-foreground)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', ...style }}>{children}</div>;
}

export function CardDescription({ children, style }) {
  return <p style={{ margin: 0, fontSize: 12.5, color: 'var(--muted-foreground)', lineHeight: 1.5, ...style }}>{children}</p>;
}

export function CardContent({ children, style }) {
  return <div style={{ flex: 1, ...style }}>{children}</div>;
}

export function CardFooter({ children, style }) {
  return <div style={{ display: 'flex', alignItems: 'center', gap: 14, paddingTop: 12, borderTop: '1px solid var(--border)', fontSize: 12, color: 'var(--muted-foreground)', ...style }}>{children}</div>;
}

const CardIcon = ({ path }) => (
  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">{path}</svg>
);
const editPath = (
  <>
    <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7" />
    <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z" />
  </>
);
const trashPath = (
  <>
    <polyline points="3 6 5 6 21 6" />
    <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
    <line x1="10" y1="11" x2="10" y2="17" /><line x1="14" y1="11" x2="14" y2="17" />
  </>
);

// Hover-reveal Edit/Delete pair — the DS-standard card action affordance.
// Pass the `hover` value a parent <Card> gives its render-prop children.
// Stops click propagation so pressing an action never also triggers the
// card's own onClick.
export function CardActions({ hover, onEdit, onDelete, editLabel = 'Edit', deleteLabel = 'Delete', style }) {
  if (!hover || (!onEdit && !onDelete)) return null;
  const btnStyle = (danger) => ({
    display: 'inline-flex', alignItems: 'center', justifyContent: 'center', width: 26, height: 26,
    border: '1px solid var(--border)', borderRadius: 'var(--radius-md)', background: 'var(--bg-surface, var(--card))',
    color: danger ? 'var(--destructive)' : 'var(--muted-foreground)', cursor: 'pointer',
    transition: 'background var(--dur-instant, 80ms) var(--ease-standard, ease), color var(--dur-instant, 80ms) var(--ease-standard, ease)',
  });
  return (
    <span style={{ display: 'flex', gap: 4, flexShrink: 0, ...style }} onClick={(e) => e.stopPropagation()}>
      {onEdit && <button type="button" title={editLabel} aria-label={editLabel} onClick={onEdit} style={btnStyle(false)}><CardIcon path={editPath} /></button>}
      {onDelete && <button type="button" title={deleteLabel} aria-label={deleteLabel} onClick={onDelete} style={btnStyle(true)}><CardIcon path={trashPath} /></button>}
    </span>
  );
}
