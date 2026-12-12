// pages/LocationSettings.jsx — per-location settings with the inherit/override pattern.
//   Mounted as the "Settings" tab of a branch in Locations (Locations.jsx BranchDetail).
//   Every setting inherits its value from Practice settings (the PRACTICE_DEFAULTS spec
//   below mirrors SettingsCatalog.jsx); a location can explicitly override any single
//   setting, edit its local value, and reset back to inherit. Fully functional + persisted.
// Globals in: Icon, Badge, useHover (shared.jsx) · Segmented (LocationKit.jsx)
// Exports to window: LocationSettingsPanel, locSettingsStore
//
// Persistence: vitalhis_location_settings_v1 →
//   { [branchId]: { [settingKey]: <local value> } }   (key present ⇔ overridden)

const LOCSET_KEY = 'vitalhis_location_settings_v1';
const locSettingsStore = {
  load() { try { return JSON.parse(localStorage.getItem(LOCSET_KEY)) || {}; } catch (e) { return {}; } },
  save(d) { try { localStorage.setItem(LOCSET_KEY, JSON.stringify(d)); } catch (e) {} },
};

// ── setting spec — practice defaults these rows inherit ─────────────────────────
// kinds: toggle · select · segmented · time
const LOCSET_GROUPS = [
  { title: 'Scheduling', icon: 'calendar', rows: [
    { key: 'apptDuration',  kind: 'select',    label: 'Default appointment duration', desc: 'Pre-filled when booking at this location.', options: ['30 min', '45 min', '60 min', '90 min'], def: '60 min' },
    { key: 'increment',     kind: 'select',    label: 'Time increment', desc: 'Granularity of calendar slots.', options: ['5 min', '10 min', '15 min', '30 min'], def: '15 min' },
    { key: 'doubleBooking', kind: 'toggle',    label: 'Allow double-booking', desc: 'A provider can hold two appointments at once.', def: false },
    { key: 'bookingWindow', kind: 'select',    label: 'Booking window', desc: 'How far ahead appointments can be scheduled.', options: ['30 days', '60 days', '90 days', '1 year'], def: '90 days' },
  ]},
  { title: 'Online booking', icon: 'globe', rows: [
    { key: 'onlineBooking', kind: 'toggle',    label: 'Online booking', desc: 'Clients can self-schedule at this location.', def: true },
    { key: 'approval',      kind: 'toggle',    label: 'Require staff approval', desc: 'Online bookings arrive as requests until approved.', def: true },
    { key: 'leadTime',      kind: 'select',    label: 'Minimum lead time', desc: 'How soon before start an online booking is allowed.', options: ['1 hour', '2 hours', '24 hours'], def: '2 hours' },
    { key: 'showPrices',    kind: 'toggle',    label: 'Show service prices', desc: 'Prices are visible on the public booking page.', def: true },
  ]},
  { title: 'Client notifications', icon: 'bell', rows: [
    { key: 'reminders',     kind: 'toggle',    label: 'Send appointment reminders', desc: null, def: true },
    { key: 'firstReminder', kind: 'select',    label: 'First reminder', desc: null, options: ['1 hour before', '2 hours before', '24 hours before', '48 hours before'], def: '24 hours before' },
    { key: 'channel',       kind: 'segmented', label: 'Reminder channel', desc: null, options: ['Email', 'SMS', 'Both'], def: 'Both' },
    { key: 'quietStart',    kind: 'time',      label: 'Quiet hours start', desc: 'No client messages sent after this time.', def: '21:00' },
    { key: 'quietEnd',      kind: 'time',      label: 'Quiet hours end', desc: null, def: '08:00' },
  ]},
  { title: 'Cancellation policy', icon: 'clock', rows: [
    { key: 'cancelWindow',  kind: 'select',    label: 'Cancellation window', desc: 'Free-cancel cutoff before start time.', options: ['12 hours', '24 hours', '48 hours'], def: '24 hours' },
    { key: 'noShowFee',     kind: 'toggle',    label: 'Charge no-show fee', desc: null, def: false },
    { key: 'autoNoShow',    kind: 'select',    label: 'Auto-mark no-show after', desc: null, options: ['Off', '10 min', '15 min', '30 min'], def: 'Off' },
  ]},
];
const LOCSET_ROWS = LOCSET_GROUPS.flatMap((g) => g.rows);

// ── small functional controls ───────────────────────────────────────────────────
const LsToggle = ({ value, disabled, onChange }) => (
  <button onClick={disabled ? undefined : () => onChange(!value)} aria-pressed={!!value} style={{
    width: 38, height: 22, borderRadius: 9999, flexShrink: 0, position: 'relative', border: 'none', padding: 0,
    cursor: disabled ? 'default' : 'pointer',
    background: value ? 'var(--primary)' : 'var(--neutral-300)', transition: 'background .12s' }}>
    <span style={{ position: 'absolute', top: 2, left: value ? 18 : 2, width: 18, height: 18, borderRadius: '50%',
      background: '#fff', boxShadow: '0 1px 2px rgba(0,0,0,.2)', transition: 'left .12s' }} />
  </button>
);

const lsBox = { fontFamily: 'var(--font-ui)', fontSize: 12.5, color: 'var(--fg)', background: 'var(--bg-surface)',
  border: '1px solid var(--input)', borderRadius: 'var(--radius-md)', padding: '6px 9px' };

const LsSelect = ({ value, options, disabled, onChange }) => (
  <select value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)}
    style={{ ...lsBox, minWidth: 150, cursor: disabled ? 'default' : 'pointer' }}>
    {options.map((o) => <option key={o} value={o}>{o}</option>)}
  </select>
);

const LsTime = ({ value, disabled, onChange }) => (
  <input type="time" value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)}
    style={{ ...lsBox, minWidth: 104, cursor: disabled ? 'default' : 'text' }} />
);

const LsControl = ({ row, value, disabled, onChange }) => {
  if (row.kind === 'toggle') return <LsToggle value={value} disabled={disabled} onChange={onChange} />;
  if (row.kind === 'select') return <LsSelect value={value} options={row.options} disabled={disabled} onChange={onChange} />;
  if (row.kind === 'time') return <LsTime value={value} disabled={disabled} onChange={onChange} />;
  if (row.kind === 'segmented') return (
    <Segmented size="sm" value={value} onChange={disabled ? () => {} : onChange}
      options={row.options.map((o) => ({ id: o, label: o }))} />
  );
  return null;
};

// ── one setting row: label · source chip · control · override/reset action ──────
const LocSetRow = ({ row, overridden, value, onOverride, onReset, onChange }) => {
  const [hov, hoverProps] = useHover();
  return (
    <div {...hoverProps} style={{ display: 'flex', alignItems: 'center', gap: 16, padding: '13px 20px',
      borderTop: '1px solid var(--border)', background: overridden ? 'var(--primary-subtle)' : 'transparent',
      transition: 'background .15s' }}>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: row.desc ? 3 : 0 }}>
          <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--fg)' }}>{row.label}</span>
          {overridden && (
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, padding: '2px 8px', borderRadius: 9999,
              background: 'var(--primary)', color: '#fff', fontSize: 10, fontWeight: 600, letterSpacing: '.03em' }}>
              OVERRIDDEN
            </span>
          )}
        </div>
        {row.desc && <p style={{ margin: 0, fontSize: 12, color: 'var(--fg-tertiary)', lineHeight: 1.5, maxWidth: 420 }}>{row.desc}</p>}
        {!overridden && (
          <div style={{ fontSize: 11, color: 'var(--fg-tertiary)', marginTop: 3, display: 'flex', alignItems: 'center', gap: 5 }}>
            <Icon name="corner-left-up" size={11} color="var(--fg-tertiary)" /> Inherited from Practice settings
          </div>
        )}
      </div>
      <div style={{ flexShrink: 0, opacity: overridden ? 1 : 0.55, pointerEvents: overridden ? 'auto' : 'none' }}>
        <LsControl row={row} value={value} disabled={!overridden} onChange={onChange} />
      </div>
      <div style={{ flexShrink: 0, width: 74, textAlign: 'right' }}>
        {overridden ? (
          <button onClick={onReset} title="Remove the override and inherit the practice default again"
            style={{ fontSize: 11.5, fontWeight: 500, color: 'var(--fg-secondary)', background: 'none', border: 'none',
              cursor: 'pointer', padding: '4px 6px', borderRadius: 'var(--radius-sm)', fontFamily: 'var(--font-ui)',
              textDecoration: hov ? 'underline' : 'none' }}>Reset</button>
        ) : (
          <button onClick={onOverride} style={{ fontSize: 11.5, fontWeight: 500, fontFamily: 'var(--font-ui)',
            color: 'var(--sidebar-primary)', background: hov ? 'var(--primary-subtle)' : 'transparent',
            border: '1px solid var(--border)', cursor: 'pointer', padding: '4px 9px', borderRadius: 'var(--radius-md)',
            transition: 'background .12s' }}>Override</button>
        )}
      </div>
    </div>
  );
};

// ── the panel (Settings tab of a branch) ─────────────────────────────────────────
const LocationSettingsPanel = ({ branch }) => {
  const [all, setAll] = React.useState(() => locSettingsStore.load());
  const mine = all[branch.id] || {};
  const overrideCount = LOCSET_ROWS.filter((r) => r.key in mine).length;

  const commit = (next) => {
    const nextAll = { ...all, [branch.id]: next };
    if (!Object.keys(next).length) delete nextAll[branch.id];
    setAll(nextAll);
    locSettingsStore.save(nextAll);
  };
  const override = (row) => commit({ ...mine, [row.key]: row.def });
  const reset = (row) => { const n = { ...mine }; delete n[row.key]; commit(n); };
  const setVal = (row, v) => commit({ ...mine, [row.key]: v });
  const resetAll = () => commit({});

  return (
    <div style={{ maxWidth: 780 }}>
      {/* header card: how inheritance works + override count */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 16, padding: '14px 18px',
        marginBottom: 16, borderRadius: 'var(--radius-xl)', background: 'var(--bg-surface)', border: '1px solid var(--border)', boxShadow: 'var(--shadow-sm)' }}>
        <div style={{ display: 'flex', alignItems: 'flex-start', gap: 11, minWidth: 0 }}>
          <span style={{ width: 34, height: 34, borderRadius: 'var(--radius-md)', background: 'var(--primary-subtle)', flexShrink: 0,
            display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
            <Icon name="git-branch" size={16} color="var(--primary)" />
          </span>
          <div style={{ minWidth: 0 }}>
            <div style={{ fontSize: 13.5, fontWeight: 600, color: 'var(--fg)', marginBottom: 2 }}>
              {branch.name} inherits from Practice settings
            </div>
            <p style={{ margin: 0, fontSize: 12, color: 'var(--fg-secondary)', lineHeight: 1.55, maxWidth: 460 }}>
              Every setting below follows the practice default until you override it here. Overrides apply to this location only — other locations are unaffected.
            </p>
          </div>
        </div>
        <div style={{ flexShrink: 0, textAlign: 'right' }}>
          <div style={{ fontSize: 20, fontWeight: 700, color: overrideCount ? 'var(--primary)' : 'var(--fg-tertiary)', letterSpacing: '-0.01em' }}>{overrideCount}</div>
          <div style={{ fontSize: 11, color: 'var(--fg-tertiary)' }}>{overrideCount === 1 ? 'override' : 'overrides'}</div>
          {overrideCount > 0 && (
            <button onClick={resetAll} style={{ marginTop: 4, fontSize: 11, fontWeight: 500, fontFamily: 'var(--font-ui)', color: 'var(--fg-secondary)',
              background: 'none', border: 'none', cursor: 'pointer', textDecoration: 'underline', padding: 0 }}>Reset all</button>
          )}
        </div>
      </div>

      <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
        {LOCSET_GROUPS.map((g) => {
          const groupOverrides = g.rows.filter((r) => r.key in mine).length;
          return (
            <div key={g.title} style={{ background: 'var(--bg-surface)', border: '1px solid var(--border)',
              borderRadius: 'var(--radius-xl)', boxShadow: 'var(--shadow-sm)', overflow: 'hidden' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 9, padding: '14px 20px 12px' }}>
                <Icon name={g.icon} size={14} color="var(--fg-tertiary)" />
                <span style={{ fontSize: 13.5, fontWeight: 600, color: 'var(--fg)', flex: 1 }}>{g.title}</span>
                {groupOverrides > 0 && (
                  <span style={{ fontSize: 11, fontWeight: 500, color: 'var(--sidebar-primary)', padding: '2px 9px',
                    borderRadius: 9999, background: 'var(--primary-subtle)' }}>{groupOverrides} overridden</span>
                )}
              </div>
              {g.rows.map((row) => (
                <LocSetRow key={row.key} row={row}
                  overridden={row.key in mine}
                  value={(row.key in mine) ? mine[row.key] : row.def}
                  onOverride={() => override(row)}
                  onReset={() => reset(row)}
                  onChange={(v) => setVal(row, v)} />
              ))}
            </div>
          );
        })}
      </div>

      <div style={{ marginTop: 14, display: 'flex', alignItems: 'flex-start', gap: 9, padding: '11px 15px',
        border: '1px solid var(--border)', borderRadius: 'var(--radius-lg)', background: 'var(--bg-surface)' }}>
        <Icon name="info" size={13} color="var(--fg-tertiary)" style={{ marginTop: 1, flexShrink: 0 }} />
        <span style={{ fontSize: 11.5, color: 'var(--fg-tertiary)', lineHeight: 1.6 }}>
          Practice defaults are managed in <strong style={{ color: 'var(--fg-secondary)' }}>Settings → Practice</strong>.
          Changing a practice default updates every location that hasn't overridden that setting. Operating hours are managed in the <strong style={{ color: 'var(--fg-secondary)' }}>Hours &amp; Holidays</strong> tab.
        </span>
      </div>
    </div>
  );
};

Object.assign(window, { LocationSettingsPanel, locSettingsStore });
