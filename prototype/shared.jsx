// shared.jsx — VitalHIS shared components
// Exports to window: Icon, Badge, Avatar, Button, StatCard, PageHeader, SearchBar, FilterBtn, Tabs

// Hover hook — returns [hovered, props] to spread onto any element.
// Powers the smooth elevation / color transitions used across the shell.
const useHover = () => {
  const [hovered, setHovered] = React.useState(false);
  return [hovered, {
    onMouseEnter: () => setHovered(true),
    onMouseLeave: () => setHovered(false)
  }];
};

const Icon = ({ name, size = 16, strokeWidth = 1.75, color = 'currentColor', style }) => {
  const svg = window.feather?.icons[name]?.toSvg({ width: size, height: size, 'stroke-width': strokeWidth, color });
  if (!svg) return <span style={{ width: size, height: size, display: 'inline-flex' }} />;
  return <span style={{ display: 'inline-flex', alignItems: 'center', lineHeight: 1, ...style }} dangerouslySetInnerHTML={{ __html: svg }} />;
};

const BADGE_MAP = {
  confirmed: { bg: 'var(--status-info-subtle)', fg: 'var(--status-info)', dot: 'var(--status-info)' },
  active: { bg: 'var(--status-success-subtle)', fg: 'var(--status-success)', dot: 'var(--status-success)' },
  completed: { bg: 'var(--status-success-subtle)', fg: 'var(--status-success)', dot: 'var(--status-success)' },
  pending: { bg: 'var(--status-warning-subtle)', fg: 'var(--status-warning)', dot: 'var(--status-warning)' },
  cancelled: { bg: 'var(--status-error-subtle)', fg: 'var(--status-error)', dot: 'var(--status-error)' },
  draft: { bg: 'var(--status-neutral-subtle)', fg: 'var(--status-neutral)', dot: 'var(--status-neutral)' },
  overdue: { bg: 'var(--status-error-subtle)', fg: 'var(--status-error)', dot: 'var(--status-error)' },
  paid: { bg: 'var(--status-success-subtle)', fg: 'var(--status-success)', dot: 'var(--status-success)' },
  sent: { bg: 'var(--status-info-subtle)', fg: 'var(--status-info)', dot: 'var(--status-info)' },
  consultation: { bg: 'var(--appt-consultation-subtle)', fg: 'var(--appt-consultation)' },
  treatment: { bg: 'var(--appt-treatment-subtle)', fg: 'var(--appt-treatment)' },
  followup: { bg: 'var(--appt-followup-subtle)', fg: 'var(--appt-followup)' },
  assessment: { bg: 'var(--appt-assessment-subtle)', fg: 'var(--appt-assessment)' },
  group: { bg: 'var(--appt-group-subtle)', fg: 'var(--appt-group)' },
  teal: { bg: 'var(--status-teal-subtle)', fg: 'var(--status-teal)', dot: 'var(--status-teal)' },
  purple: { bg: 'var(--status-purple-subtle)', fg: 'var(--status-purple)', dot: 'var(--status-purple)' },
  pink: { bg: 'var(--status-pink-subtle)', fg: 'var(--status-pink)', dot: 'var(--status-pink)' },
  orange: { bg: 'var(--status-orange-subtle)', fg: 'var(--status-orange)', dot: 'var(--status-orange)' }
};

const Badge = ({ status, label, pill = true }) => {
  const s = BADGE_MAP[status] || BADGE_MAP.draft;
  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, padding: pill ? '3px 9px' : '3px 8px',
      borderRadius: pill ? 9999 : 4, background: s.bg, color: s.fg, fontSize: 12, fontWeight: 500, lineHeight: 1, whiteSpace: 'nowrap' }}>
      {s.dot && <span style={{ width: 6, height: 6, borderRadius: '50%', background: s.dot, flexShrink: 0 }} />}
      {label}
    </span>);

};

const AV_COLORS = [
['#F2F2F6', '#56565F'], ['#EDE9FE', '#7C3AED'], ['#EBF5EF', '#2E7D52'],
['#FEF3C7', '#B45309'], ['#FCE7F3', '#DB2777'], ['#FEE2E2', '#C0392B']];


const Avatar = ({ name = '', size = 30 }) => {
  const initials = name.split(' ').slice(0, 2).map((w) => w[0]).join('').toUpperCase() || '?';
  const [bg, fg] = AV_COLORS[(name.charCodeAt(0) || 0) % AV_COLORS.length];
  return (
    <div style={{ width: size, height: size, borderRadius: '50%', background: bg, color: fg, flexShrink: 0,
      display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: size * 0.36, fontWeight: 600 }}>
      {initials}
    </div>);

};

const Button = ({ children, variant = 'primary', size = 'md', icon, onClick, disabled, style: sx = {} }) => {
  const [hov, hoverProps] = useHover();
  const pad = size === 'sm' ? '5px 11px' : size === 'lg' ? '9px 18px' : '7px 14px';
  const fs = size === 'sm' ? 13 : size === 'lg' ? 15 : 14;
  const varStyles = variant === 'primary' ? { background: hov ? 'var(--primary-hover)' : 'var(--primary)', color: 'var(--primary-fg)', border: '1px solid transparent', boxShadow: hov ? 'var(--shadow-md)' : 'var(--shadow-xs)' } :
  variant === 'secondary' ? { background: hov ? 'var(--accent)' : 'var(--bg-surface)', color: 'var(--fg)', border: '1px solid var(--border)', boxShadow: hov ? 'var(--shadow-sm)' : 'var(--shadow-xs)' } :
  variant === 'ghost' ? { background: hov ? 'var(--accent)' : 'transparent', color: 'var(--fg)', border: '1px solid transparent' } :
  variant === 'danger' ? { background: hov ? 'var(--destructive-hover, var(--destructive))' : 'var(--destructive)', color: 'var(--destructive-foreground)', border: '1px solid transparent', boxShadow: hov ? 'var(--shadow-md)' : 'var(--shadow-xs)' } :
  { background: hov ? 'var(--accent)' : 'var(--secondary)', color: 'var(--secondary-foreground)', border: '1px solid transparent' };
  return (
    <button {...hoverProps} onClick={onClick} disabled={disabled} style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 6,
      fontFamily: 'var(--font-ui)', fontWeight: 500, cursor: disabled ? 'not-allowed' : 'pointer',
      borderRadius: 'var(--radius-md)',
      transition: 'background 140ms ease, box-shadow 140ms ease, transform 140ms ease, color 140ms ease',
      transform: !disabled && hov ? 'translateY(-1px)' : 'translateY(0)', opacity: disabled ? 0.5 : 1,
      padding: pad, fontSize: fs, ...varStyles, ...sx }}>
      {icon && <Icon name={icon} size={14} />}
      {children}
    </button>);

};

const StatCard = ({ icon, value, label, delta, deltaUp = true }) =>
<div style={{ background: 'var(--bg-surface)', border: '1px solid var(--border)', borderRadius: 'var(--radius-xl)', padding: '18px 20px', boxShadow: 'var(--shadow-sm)', flex: 1, minWidth: 0 }}>
    {icon &&
  <div style={{ width: 34, height: 34, borderRadius: 'var(--radius-md)', background: 'var(--primary-subtle)',
    display: 'flex', alignItems: 'center', justifyContent: 'center', marginBottom: 12 }}>
        <Icon name={icon} size={16} color="var(--primary)" />
      </div>
  }
    <div style={{ fontSize: 28, fontWeight: 700, color: 'var(--fg)', letterSpacing: '-0.02em', lineHeight: 1, marginBottom: 4 }}>{value}</div>
    <div style={{ fontSize: 12, color: 'var(--fg-secondary)' }}>{label}</div>
    {delta &&
  <div style={{ fontSize: 12, fontWeight: 500, marginTop: 8, display: 'flex', alignItems: 'center', gap: 3,
    color: deltaUp ? 'var(--status-success)' : 'var(--status-error)' }}>
        <Icon name={deltaUp ? 'trending-up' : 'trending-down'} size={12} />
        {delta}
      </div>
  }
  </div>;


const PageHeader = ({ title, subtitle, children }) =>
<div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', marginBottom: 24 }}>
    <div>
      <h1 style={{ fontFamily: 'var(--font-display)', fontSize: 22, fontWeight: 600, color: 'var(--fg)',
      letterSpacing: '-0.01em', lineHeight: 1.2, margin: 0, marginBottom: subtitle ? 4 : 0 }}>{title}</h1>
      {subtitle && <p style={{ margin: 0, fontSize: 13, color: 'var(--fg-secondary)' }}>{subtitle}</p>}
    </div>
    {children && <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>{children}</div>}
  </div>;


const SearchBar = ({ placeholder = 'Search…', style: sx = {} }) =>
<div style={{ display: 'flex', alignItems: 'center', gap: 7, background: 'var(--bg-surface)',
  border: '1px solid var(--input)', borderRadius: 'var(--radius-md)', padding: '7px 11px', ...sx }}>
    <Icon name="search" size={14} color="var(--fg-tertiary)" />
    <input type="text" placeholder={placeholder} style={{ border: 'none', outline: 'none',
    fontFamily: 'var(--font-ui)', fontSize: 13, color: 'var(--fg)', background: 'transparent', flex: 1 }} />
  </div>;


const FilterBtn = ({ children, icon = 'filter' }) => {
  const [hov, hoverProps] = useHover();
  return (
    <button {...hoverProps} style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '7px 12px',
      border: '1px solid var(--input)', borderRadius: 'var(--radius-md)',
      background: hov ? 'var(--accent)' : 'var(--bg-surface)',
      transition: 'background 140ms ease, box-shadow 140ms ease, transform 140ms ease, color 140ms ease',
      transform: hov ? 'translateY(-1px)' : 'translateY(0)',
      boxShadow: hov ? 'var(--shadow-sm)' : 'var(--shadow-xs)',
      fontFamily: 'var(--font-ui)', fontSize: 13, color: hov ? 'var(--fg)' : 'var(--fg-secondary)', cursor: 'pointer', whiteSpace: 'nowrap' }}>
      <Icon name={icon} size={13} />
      {children}
    </button>);

};

const Tabs = ({ items, active, onChange }) =>
<div style={{ display: 'flex', gap: 2, background: 'var(--muted)', padding: 3, borderRadius: 'var(--radius-lg)', width: 'fit-content' }}>
    {items.map((item) =>
  <button key={item.id} onClick={() => onChange(item.id)} style={{ padding: '6px 14px', borderRadius: 'var(--radius-sm)', border: 'none',
    cursor: 'pointer', fontFamily: 'var(--font-ui)', fontSize: 13, fontWeight: 500,
    background: active === item.id ? 'var(--bg-surface)' : 'transparent',
    color: active === item.id ? 'var(--fg)' : 'var(--fg-tertiary)',
    boxShadow: active === item.id ? 'var(--shadow-xs)' : 'none' }}>
        {item.label}
        {item.count != null &&
    <span style={{ marginLeft: 5, fontSize: 11, fontWeight: 600, padding: '1px 5px', borderRadius: 9999,
      background: 'var(--bg-overlay)', color: 'var(--fg-secondary)' }}>{item.count}</span>
    }
      </button>
  )}
  </div>;


// ── Error boundary ────────────────────────────────────────────────────────────
// Catches render errors in any screen so a single failing page never blanks the
// whole app. Shows a graceful fallback with a recover action. Reset it by giving
// it a `resetKey` (e.g. the current screen id) — changing the key clears the error.
class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { error: null };
  }
  static getDerivedStateFromError(error) {
    return { error };
  }
  componentDidUpdate(prevProps) {
    if (prevProps.resetKey !== this.props.resetKey && this.state.error) {
      this.setState({ error: null });
    }
  }
  render() {
    if (this.state.error) {
      return (
        <div style={{ height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 40 }}>
          <div style={{ maxWidth: 420, textAlign: 'center', background: 'var(--bg-surface)', border: '1px solid var(--border)',
            borderRadius: 'var(--radius-xl)', boxShadow: 'var(--shadow-sm)', padding: '32px 28px' }}>
            <div style={{ width: 44, height: 44, borderRadius: 'var(--radius-md)', margin: '0 auto 16px',
              background: 'var(--status-error-subtle)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
              <Icon name="alert-triangle" size={22} color="var(--status-error)" />
            </div>
            <div style={{ fontSize: 16, fontWeight: 600, color: 'var(--fg)', marginBottom: 6 }}>This view ran into a problem</div>
            <p style={{ margin: '0 0 20px', fontSize: 13, color: 'var(--fg-secondary)', lineHeight: 1.5 }}>
              Something went wrong while loading this page. Your data is safe — try again or head back.
            </p>
            <div style={{ display: 'flex', gap: 8, justifyContent: 'center' }}>
              <Button variant="secondary" size="sm" icon="rotate-cw" onClick={() => this.setState({ error: null })}>Try again</Button>
              {this.props.onBack && <Button variant="primary" size="sm" icon="arrow-left" onClick={this.props.onBack}>Back to safety</Button>}
            </div>
          </div>
        </div>);

    }
    return this.props.children;
  }
}

Object.assign(window, { useHover, Icon, Badge, Avatar, Button, StatCard, PageHeader, SearchBar, FilterBtn, Tabs, BADGE_MAP, AV_COLORS, ErrorBoundary });