// pages/Configuration.jsx — Configuration (fixed-field value lists) — the EDITOR.
//   The lists themselves (fields, locked system defaults, store, resolvers) live in
//   pages/FixedFields.jsx, which loads first and is what the rest of the app reads —
//   so anything added/renamed/recoloured/deactivated here shows up immediately in
//   Appointments, Calendar, the New-appointment drawer and the Clients directory.
//   Practices add their own CUSTOM values and have full CRUD + enable/disable over
//   those; SYSTEM DEFAULTS stay view-only so workflow logic keyed to them survives.
//   Globals in: Icon, Button, PageHeader (shared.jsx) · TextInput, IconBtn (LocationKit.jsx)
//     CONFIG_FIELDS, fieldById, configStore, configValues, CFG_TONES, toneOf (FixedFields.jsx)
//     roleAtLeast, SETTINGS_ROLES (SettingsCatalog.jsx) · window.logAudit (AuditLogKit.jsx)
//   Exports to window: ConfigurationScreen

// ── entrance keyframes (injected once) ──────────────────────────────────────────
(() => {
  if (document.getElementById('vh-config-anim')) return;
  const s = document.createElement('style');
  s.id = 'vh-config-anim';
  s.textContent =
    '@keyframes vhCfgFade{from{opacity:0}to{opacity:1}}' +
    '@keyframes vhCfgPop{from{opacity:0;transform:translateY(8px) scale(.98)}to{opacity:1;transform:none}}' +
    '@media (prefers-reduced-motion: reduce){.vh-cfg-pop,.vh-cfg-fade{animation:none !important}}';
  document.head.appendChild(s);
})();

// A live value badge — same shape as the app's status pills.
const ValueBadge = ({ label, tone, muted }) => {
  const t = toneOf(tone);
  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, padding: '3px 10px', borderRadius: 9999,
      background: t.bg, color: t.fg, fontSize: 12, fontWeight: 500, lineHeight: 1, whiteSpace: 'nowrap',
      opacity: muted ? 0.5 : 1, filter: muted ? 'grayscale(0.35)' : 'none' }}>
      <span style={{ width: 6, height: 6, borderRadius: '50%', background: t.fg, flexShrink: 0 }} />
      {label}
    </span>
  );
};

const slugify = (s) => s.toLowerCase().trim().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '') || 'value';

// ── tone picker (custom radio of colour swatches) ────────────────────────────────
// usedTones: tone ids already assigned to OTHER values on this field — flagged so two
// values don't end up visually indistinguishable (e.g. two statuses both Blue).
const TonePicker = ({ value, label, onChange, usedTones = [] }) => (
  <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
      {CFG_TONES.map((t) => {
        const active = t.id === value;
        const inUse = usedTones.includes(t.id) && !active;
        return (
          <button key={t.id} type="button" onClick={() => onChange(t.id)}
            title={inUse ? `${t.label} — already used by another value` : t.label}
            style={{ position: 'relative', display: 'inline-flex', alignItems: 'center', gap: 7, padding: '6px 11px 6px 8px', cursor: 'pointer',
              borderRadius: 'var(--radius-md)', background: active ? t.bg : 'var(--bg-surface)',
              border: `1.5px solid ${active ? t.fg : 'var(--input)'}`, transition: 'border-color var(--dur-fast) var(--ease-standard), background var(--dur-fast) var(--ease-standard)' }}>
            <span style={{ width: 15, height: 15, borderRadius: '50%', background: t.fg, flexShrink: 0,
              boxShadow: active ? '0 0 0 2px var(--bg-surface), 0 0 0 3.5px ' + t.fg : 'none' }} />
            <span style={{ fontSize: 12, fontWeight: active ? 600 : 500, color: active ? t.fg : 'var(--fg-secondary)' }}>{label ? (label + ' ') : ''}{t.label}</span>
            {inUse && <span aria-hidden="true" style={{ width: 5, height: 5, borderRadius: '50%', background: 'var(--fg-tertiary)', flexShrink: 0 }} />}
          </button>
        );
      })}
    </div>
    {usedTones.includes(value) && (
      <div style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: 11.5, color: 'var(--fg-tertiary)' }}>
        <Icon name="alert-triangle" size={12} color="var(--status-warning)" />
        This colour is already used by another value — consider a different one so they stay easy to tell apart.
      </div>
    )}
  </div>
);

// ── add / edit modal ─────────────────────────────────────────────────────────────
const ValueModal = ({ field, editing, existing, onClose, onSave }) => {
  const [label, setLabel] = React.useState(editing ? editing.label : '');
  const [tone, setTone] = React.useState(editing ? editing.tone : 'info');
  const [active, setActive] = React.useState(editing ? editing.active !== false : true);
  const [err, setErr] = React.useState('');

  const validate = () => {
    const name = label.trim();
    if (!name) return `Enter a ${field.valueNoun} name.`;
    if (name.length > 40) return 'Keep it under 40 characters.';
    const clash = existing.some((v) => v.label.toLowerCase() === name.toLowerCase() && (!editing || v.id !== editing.id));
    if (clash) return `A ${field.valueNoun} called “${name}” already exists.`;
    return '';
  };
  const submit = () => {
    const problem = validate();
    if (problem) { setErr(problem); return; }
    onSave({ id: editing ? editing.id : null, label: label.trim(), tone, active });
  };
  React.useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'Escape') { e.preventDefault(); onClose(); }
      if (e.key === 'Enter' && (e.target.tagName !== 'BUTTON')) { e.preventDefault(); submit(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  return (
    <div role="dialog" aria-modal="true" aria-label={editing ? 'Edit value' : 'Add value'}
      style={{ position: 'fixed', inset: 0, zIndex: 320, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 24 }}>
      <div onClick={onClose} className="vh-cfg-fade" style={{ position: 'absolute', inset: 0, background: 'rgba(15,23,42,.42)', backdropFilter: 'blur(2px)', animation: 'vhCfgFade 150ms var(--ease-standard)' }} />
      <div className="vh-cfg-pop" style={{ position: 'relative', width: 460, maxWidth: '94vw', background: 'var(--bg-surface)', borderRadius: 'var(--radius-2xl)',
        boxShadow: 'var(--shadow-xl)', overflow: 'hidden', animation: 'vhCfgPop 200ms var(--ease-decelerate)' }}>
        <div style={{ padding: '18px 22px', borderBottom: '1px solid var(--border)' }}>
          <h2 style={{ fontFamily: 'var(--font-display)', fontSize: 16, fontWeight: 600, color: 'var(--fg)', margin: 0 }}>
            {editing ? `Edit ${field.valueNoun}` : `Add ${field.valueNoun}`}
          </h2>
          <p style={{ margin: '3px 0 0', fontSize: 12.5, color: 'var(--fg-tertiary)' }}>{field.label}</p>
        </div>
        <div style={{ padding: '20px 22px', display: 'flex', flexDirection: 'column', gap: 18 }}>
          <label style={{ display: 'flex', flexDirection: 'column', gap: 7 }}>
            <span style={{ fontSize: 12.5, fontWeight: 500, color: 'var(--fg)' }}>Name</span>
            <TextInput autoFocus value={label} placeholder={`e.g. ${field.id === 'appointment_status' ? 'Client cancelled' : 'Custom ' + field.valueNoun}`}
              onChange={(e) => { setLabel(e.target.value); if (err) setErr(''); }} />
          </label>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <span style={{ fontSize: 12.5, fontWeight: 500, color: 'var(--fg)' }}>Colour</span>
            <TonePicker value={tone} onChange={setTone}
              usedTones={existing.filter((v) => !editing || v.id !== editing.id).map((v) => v.tone)} />
          </div>
          {editing && (
            <label style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, cursor: 'pointer' }}>
              <span style={{ minWidth: 0 }}>
                <span style={{ display: 'block', fontSize: 12.5, fontWeight: 500, color: 'var(--fg)' }}>Active</span>
                <span style={{ fontSize: 11.5, color: 'var(--fg-tertiary)' }}>Inactive values are hidden from new records but kept on existing ones.</span>
              </span>
              <span onClick={() => setActive((a) => !a)} style={{ width: 40, height: 23, borderRadius: 9999, flexShrink: 0, position: 'relative', display: 'inline-block',
                background: active ? 'var(--primary)' : 'var(--neutral-300)', transition: 'background var(--dur-fast) var(--ease-standard)' }}>
                <span style={{ position: 'absolute', top: 2.5, left: active ? 19.5 : 2.5, width: 18, height: 18, borderRadius: '50%', background: '#fff',
                  boxShadow: '0 1px 2px rgba(0,0,0,.25)', transition: 'left var(--dur-fast) var(--ease-standard)' }} />
              </span>
            </label>
          )}
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '11px 14px', borderRadius: 'var(--radius-md)', background: 'var(--muted)' }}>
            <span style={{ fontSize: 11, fontWeight: 600, letterSpacing: '.05em', textTransform: 'uppercase', color: 'var(--fg-tertiary)' }}>Preview</span>
            <ValueBadge label={label.trim() || `New ${field.valueNoun}`} tone={tone} muted={editing && !active} />
          </div>
          {err && (
            <div style={{ display: 'flex', alignItems: 'center', gap: 7, fontSize: 12, color: 'var(--status-error)' }}>
              <Icon name="alert-circle" size={13} color="var(--status-error)" />{err}
            </div>
          )}
        </div>
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, padding: '14px 22px', borderTop: '1px solid var(--border)' }}>
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button variant="primary" icon={editing ? 'check' : 'plus'} onClick={submit}>{editing ? 'Save changes' : `Add ${field.valueNoun}`}</Button>
        </div>
      </div>
    </div>
  );
};

// ── delete confirm ───────────────────────────────────────────────────────────────
const DeleteModal = ({ field, value, onClose, onConfirm }) => {
  React.useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') { e.preventDefault(); onClose(); } };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div role="dialog" aria-modal="true" aria-label="Delete value"
      style={{ position: 'fixed', inset: 0, zIndex: 320, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 24 }}>
      <div onClick={onClose} className="vh-cfg-fade" style={{ position: 'absolute', inset: 0, background: 'rgba(15,23,42,.42)', backdropFilter: 'blur(2px)', animation: 'vhCfgFade 150ms var(--ease-standard)' }} />
      <div className="vh-cfg-pop" style={{ position: 'relative', width: 420, maxWidth: '94vw', background: 'var(--bg-surface)', borderRadius: 'var(--radius-2xl)',
        boxShadow: 'var(--shadow-xl)', overflow: 'hidden', animation: 'vhCfgPop 200ms var(--ease-decelerate)' }}>
        <div style={{ padding: '18px 22px', borderBottom: '1px solid var(--border)' }}>
          <h2 style={{ fontFamily: 'var(--font-display)', fontSize: 16, fontWeight: 600, color: 'var(--fg)', margin: 0 }}>Delete {field.valueNoun}?</h2>
        </div>
        <div style={{ padding: '20px 22px', display: 'flex', flexDirection: 'column', gap: 14 }}>
          <p style={{ margin: 0, fontSize: 13, color: 'var(--fg-secondary)', lineHeight: 1.55 }}>
            <ValueBadge label={value.label} tone={value.tone} /> will be removed from the {field.valueNoun} list. Records already using it keep the label, but it can no longer be assigned. This can’t be undone.
          </p>
        </div>
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, padding: '14px 22px', borderTop: '1px solid var(--border)' }}>
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button variant="danger" icon="trash-2" onClick={onConfirm}>Delete</Button>
        </div>
      </div>
    </div>
  );
};

// ── a single value row ───────────────────────────────────────────────────────────
const ValueRow = ({ field, value, canManage, onEdit, onDelete }) => {
  const [hov, hoverProps] = useHover();
  return (
    <div {...hoverProps} style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '11px 16px', borderTop: '1px solid var(--border)',
      background: hov && !value.system ? 'var(--accent)' : 'transparent', transition: 'background var(--dur-fast) var(--ease-standard)' }}>
      <ValueBadge label={value.label} tone={value.tone} muted={!value.active} />
      <div style={{ flex: 1 }} />
      {value.system ? (
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, padding: '3px 9px', borderRadius: 9999, background: 'var(--muted)',
          fontSize: 11, fontWeight: 500, color: 'var(--fg-tertiary)' }} title="System default — cannot be edited or deleted">
          <Icon name="lock" size={11} color="var(--fg-tertiary)" /> Default
        </span>
      ) : (
        <>
          {!value.active && <span style={{ fontSize: 11, fontWeight: 500, color: 'var(--fg-tertiary)', marginRight: 2 }}>Inactive</span>}
          <span style={{ fontSize: 11, fontWeight: 500, color: 'var(--status-info)', background: 'var(--status-info-subtle)', borderRadius: 9999, padding: '3px 9px' }}>Custom</span>
          {canManage && (
            <div style={{ display: 'flex', gap: 4, opacity: hov ? 1 : 0.45, transition: 'opacity var(--dur-fast) var(--ease-standard)' }}>
              <IconBtn icon="edit-2" size={28} title="Edit" onClick={() => onEdit(value)} />
              <IconBtn icon="trash-2" size={28} title="Delete" danger onClick={() => onDelete(value)} />
            </div>
          )}
        </>
      )}
    </div>
  );
};

// ── one field's detail panel ─────────────────────────────────────────────────────
const FieldDetail = ({ field, store, canManage, onChange }) => {
  const [modal, setModal] = React.useState(null); // { editing } | { editing:value } | { del:value }
  const values = configValues(field.id, store);
  const custom = values.filter((v) => !v.system);

  const persist = (nextCustom, audit) => {
    const next = { ...store, [field.id]: nextCustom };
    onChange(next);
    if (audit && window.logAudit) window.logAudit(audit);
  };
  const save = ({ id, label, tone, active }) => {
    const list = store[field.id] || [];
    if (id) {
      const before = list.find((v) => v.id === id);
      persist(list.map((v) => v.id === id ? { ...v, label, tone, active } : v), {
        action: 'changed', resourceType: 'Settings', resource: 'Configuration', page: 'Settings › Terminology',
        summary: `Edited ${field.valueNoun} “${label}” in ${field.label}`,
        diff: before ? [
          before.label !== label && { field: 'Name', before: before.label, after: label },
          before.tone !== tone && { field: 'Colour', before: toneOf(before.tone).label, after: toneOf(tone).label },
          (before.active !== false) !== active && { field: 'Active', before: before.active !== false ? 'Yes' : 'No', after: active ? 'Yes' : 'No' },
        ].filter(Boolean) : [],
      });
    } else {
      let base = slugify(label), nid = base, n = 2;
      const taken = new Set(values.map((v) => v.id));
      while (taken.has(nid)) nid = `${base}_${n++}`;
      persist([...list, { id: nid, label, tone, active }], {
        action: 'created', resourceType: 'Settings', resource: 'Configuration', page: 'Settings › Terminology',
        summary: `Added ${field.valueNoun} “${label}” to ${field.label}`,
      });
    }
    setModal(null);
  };
  const del = (value) => {
    persist((store[field.id] || []).filter((v) => v.id !== value.id), {
      action: 'deleted', resourceType: 'Settings', resource: 'Configuration', page: 'Settings › Terminology',
      summary: `Deleted ${field.valueNoun} “${value.label}” from ${field.label}`,
    });
    setModal(null);
  };

  return (
    <div style={{ padding: '28px 28px 48px', maxWidth: 760 }}>
      <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 16, marginBottom: 6 }}>
        <div style={{ minWidth: 0 }}>
          <PageHeader title={field.label} subtitle={field.desc} />
        </div>
      </div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 18, fontSize: 12, color: 'var(--fg-tertiary)' }}>
        <Icon name="grid" size={13} color="var(--fg-tertiary)" />
        Used on <strong style={{ color: 'var(--fg-secondary)', fontWeight: 600 }}>{field.usedOn}</strong>
      </div>

      <div style={{ background: 'var(--bg-surface)', border: '1px solid var(--border)', borderRadius: 'var(--radius-xl)', boxShadow: 'var(--shadow-sm)', overflow: 'hidden' }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, padding: '14px 16px' }}>
          <div style={{ fontSize: 13.5, fontWeight: 600, color: 'var(--fg)' }}>
            {field.valueNounPlural.charAt(0).toUpperCase() + field.valueNounPlural.slice(1)}
            <span style={{ marginLeft: 8, fontSize: 12, fontWeight: 500, color: 'var(--fg-tertiary)' }}>{values.length} total · {custom.length} custom</span>
          </div>
          {canManage && <Button variant="primary" size="sm" icon="plus" onClick={() => setModal({ editing: null })}>Add {field.valueNoun}</Button>}
        </div>
        {values.map((v) => (
          <ValueRow key={v.id} field={field} value={v} canManage={canManage}
            onEdit={(val) => setModal({ editing: val })} onDelete={(val) => setModal({ del: val })} />
        ))}
        {!custom.length && (
          <div style={{ borderTop: '1px solid var(--border)', padding: '18px 16px', display: 'flex', alignItems: 'center', gap: 10,
            background: 'var(--muted)', fontSize: 12.5, color: 'var(--fg-tertiary)' }}>
            <Icon name="plus-circle" size={14} color="var(--fg-tertiary)" />
            No custom {field.valueNounPlural} yet.{canManage ? ` Add one to extend the defaults above.` : ''}
          </div>
        )}
      </div>

      <div style={{ marginTop: 14, display: 'flex', alignItems: 'flex-start', gap: 9, padding: '12px 16px', border: '1px solid var(--border)', borderRadius: 'var(--radius-lg)', background: 'var(--bg-surface)' }}>
        <Icon name="lock" size={14} color="var(--fg-tertiary)" style={{ marginTop: 1, flexShrink: 0 }} />
        <div style={{ fontSize: 12, color: 'var(--fg-secondary)', lineHeight: 1.6 }}>
          <strong style={{ color: 'var(--fg)' }}>Default {field.valueNounPlural}</strong> are built in and locked — they can’t be edited or deleted because core workflows depend on them. Everything you add is fully yours to rename, recolour, deactivate or delete.
        </div>
      </div>

      {modal && modal.del && <DeleteModal field={field} value={modal.del} onClose={() => setModal(null)} onConfirm={() => del(modal.del)} />}
      {modal && !modal.del && <ValueModal field={field} editing={modal.editing} existing={values} onClose={() => setModal(null)} onSave={save} />}
    </div>
  );
};

// ── field tab (horizontal picker — replaces the old nested rail) ─────────────────
const FieldTab = ({ field, active, count, onPick }) => {
  const [hov, hoverProps] = useHover();
  return (
    <button {...hoverProps} onClick={() => onPick(field.id)} style={{ display: 'flex', alignItems: 'center', gap: 9, textAlign: 'left', flexShrink: 0,
      padding: '8px 13px', border: `1px solid ${active ? 'var(--primary)' : 'var(--border)'}`, borderRadius: 'var(--radius-lg)', cursor: 'pointer', fontFamily: 'var(--font-ui)',
      background: active ? 'var(--primary-subtle)' : (hov ? 'var(--accent)' : 'var(--bg-surface)'),
      transition: 'background var(--dur-fast) var(--ease-standard), border-color var(--dur-fast) var(--ease-standard)' }}>
      <span style={{ width: 28, height: 28, borderRadius: 'var(--radius-md)', flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'center',
        background: active ? 'var(--primary)' : 'var(--muted)', transition: 'background var(--dur-fast) var(--ease-standard)' }}>
        <Icon name={field.icon} size={15} color={active ? '#fff' : 'var(--fg-secondary)'} />
      </span>
      <span style={{ minWidth: 0 }}>
        <span style={{ display: 'block', fontSize: 13, fontWeight: active ? 600 : 500, color: active ? 'var(--sidebar-primary)' : 'var(--fg)', whiteSpace: 'nowrap' }}>{field.label}</span>
        <span style={{ display: 'block', fontSize: 11, color: 'var(--fg-tertiary)' }}>{count} value{count === 1 ? '' : 's'}</span>
      </span>
    </button>
  );
};

// ── screen ───────────────────────────────────────────────────────────────────────
// Single column: a horizontal field picker over the detail (no nested sidebar).
// `role` comes from the Settings preview-role; the parent category already blocks
// below-manager roles, but we still derive canManage so field-level gating is
// explicit and future-proof.
const ConfigurationScreen = ({ role = 'owner' }) => {
  const [store, setStore] = React.useState(() => configStore.load());
  const [fieldId, setFieldId] = React.useState(CONFIG_FIELDS[0].id);
  const canManage = roleAtLeast(role, 'manager');
  const field = fieldById(fieldId);

  const onChange = (next) => { setStore(next); configStore.save(next); };
  const countFor = (fid) => configValues(fid, store).length;

  return (
    <div style={{ height: '100%', minHeight: 0, overflowY: 'auto' }}>
      <div style={{ padding: '20px 28px 0', maxWidth: 900 }}>
        <div style={{ fontSize: 11, fontWeight: 600, letterSpacing: '.08em', textTransform: 'uppercase', color: 'var(--fg-tertiary)', marginBottom: 9 }}>Fixed field</div>
        <div style={{ display: 'flex', gap: 9, overflowX: 'auto', paddingBottom: 4 }}>
          {CONFIG_FIELDS.map((f) => (
            <FieldTab key={f.id} field={f} active={f.id === fieldId} count={countFor(f.id)} onPick={setFieldId} />
          ))}
        </div>
      </div>
      <FieldDetail field={field} store={store} canManage={canManage} onChange={onChange} />
    </div>
  );
};

Object.assign(window, { ConfigurationScreen });
