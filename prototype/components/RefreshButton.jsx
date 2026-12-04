// RefreshButton — VitalHIS "reload data" control. Idle state shows a refresh
// icon; while `loading` is true the icon slot swaps to a small scrolling ECG
// trace (a cardiac-monitor sweep) instead of a generic spinner, so the wait
// state reads in the same visual language as the app's vitals displays.
// Controlled: the host owns `loading` — set it true before the fetch/refetch
// and false when it resolves — so the button can't be double-fired mid-request
// and the host stays in charge of whatever audit/RBAC logic gates the reload.

const RbMotion = () => (
  <style dangerouslySetInnerHTML={{ __html: `
    @keyframes rb-ecg-draw { 0% { stroke-dashoffset: 1; } 60% { stroke-dashoffset: 0; } 100% { stroke-dashoffset: 0; } }
    @keyframes rb-ecg-pulse { 0%, 100% { opacity: .35; } 50% { opacity: 1; } }
    .rb-ecg-track { animation: rb-ecg-draw 1.3s linear infinite; }
    .rb-btn:focus-visible { outline: 2px solid var(--ring); outline-offset: 2px; }
    @media (prefers-reduced-motion: reduce) {
      .rb-ecg-track { animation: rb-ecg-pulse 1.4s ease-in-out infinite; stroke-dashoffset: 0; }
    }
  ` }} />
);

// One heartbeat period (P–QRS–T), 40 units wide — drawn once, in place.
const ECG_D = 'M0,9 L4,9 Q6,3 8,9 L14,9 L15.5,12 L17,1 L18.5,16 L20,9 L27,9 Q30,2 33,9 L40,9';

const RefreshIcon = ({ size = 16, color = 'currentColor' }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round">
    <polyline points="23 4 23 10 17 10" />
    <polyline points="1 20 1 14 7 14" />
    <path d="M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15" />
  </svg>
);

const EcgTrace = ({ stroke }) => (
  <span style={{ display: 'inline-block', width: 40, height: 18, flexShrink: 0 }}>
    <svg width={40} height={18} viewBox="0 0 40 18">
      <path className="rb-ecg-track" d={ECG_D} pathLength={1} fill="none" stroke={stroke} strokeWidth={1.75}
        strokeLinecap="round" strokeLinejoin="round" strokeDasharray={1} strokeDashoffset={1} />
    </svg>
  </span>
);

const SIZE = {
  sm: { pad: '5px 11px', fs: 13 },
  md: { pad: '7px 14px', fs: 14 },
  lg: { pad: '9px 18px', fs: 15 },
};

const VARIANT = {
  primary:   { bg: 'var(--primary)', hoverBg: 'var(--primary-hover, var(--primary))', fg: 'var(--primary-foreground)', border: '1px solid transparent', shadow: true },
  secondary: { bg: 'var(--bg-surface, var(--card))', hoverBg: 'var(--accent)', fg: 'var(--foreground)', border: '1px solid var(--border)', shadow: true },
  ghost:     { bg: 'transparent', hoverBg: 'var(--accent)', fg: 'var(--foreground)', border: '1px solid transparent', shadow: false },
};

export function RefreshButton({
  label = 'Refresh', loadingLabel, loading = false, onClick,
  variant = 'secondary', size = 'md', disabled = false, disabledReason,
  iconOnly = false, style: sx = {},
}) {
  const [hov, setHov] = React.useState(false);
  const s = SIZE[size] || SIZE.md;
  const v = VARIANT[variant] || VARIANT.secondary;
  const isDisabled = disabled || loading;
  const text = loading && loadingLabel ? loadingLabel : label;
  const iconColor = variant === 'primary' ? v.fg : 'var(--fg-secondary, var(--muted-foreground))';

  return (
    <button
      type="button"
      className="rb-btn"
      onClick={isDisabled ? undefined : onClick}
      disabled={isDisabled}
      aria-busy={loading}
      aria-label={iconOnly ? text : undefined}
      title={disabled && !loading && disabledReason ? disabledReason : (iconOnly ? text : undefined)}
      onMouseEnter={() => setHov(true)}
      onMouseLeave={() => setHov(false)}
      style={{
        position: 'relative', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 8,
        fontFamily: 'var(--font-ui)', fontWeight: 500, fontSize: s.fs,
        padding: iconOnly ? 0 : s.pad,
        width: iconOnly ? 34 : undefined, height: iconOnly ? 34 : undefined,
        borderRadius: 'var(--radius-md)',
        background: !isDisabled && hov ? v.hoverBg : v.bg,
        color: v.fg, border: v.border,
        boxShadow: v.shadow ? (!isDisabled && hov ? 'var(--shadow-md)' : 'var(--shadow-xs)') : 'none',
        cursor: isDisabled ? 'not-allowed' : 'pointer',
        opacity: disabled && !loading ? 0.5 : 1,
        transform: !isDisabled && hov ? 'translateY(-1px)' : 'translateY(0)',
        transition: 'background var(--dur-fast, .15s) var(--ease-standard, ease), box-shadow var(--dur-fast, .15s) var(--ease-standard, ease), transform var(--dur-fast, .15s) var(--ease-standard, ease), color var(--dur-fast, .15s) var(--ease-standard, ease)',
        ...sx,
      }}
    >
      <RbMotion />
      <span style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', width: 40, height: 18, flexShrink: 0 }}>
        {loading ? <EcgTrace stroke={iconColor} /> : <RefreshIcon size={16} color={iconColor} />}
      </span>
      {!iconOnly && <span>{text}</span>}
      <span style={{ position: 'absolute', width: 1, height: 1, padding: 0, margin: -1, overflow: 'hidden', clip: 'rect(0,0,0,0)', whiteSpace: 'nowrap', border: 0 }} aria-live="polite">
        {loading ? 'Refreshing' : ''}
      </span>
    </button>
  );
}
