// Tweaks.jsx — VitalHIS expressive tweak layer
// Three levers that reshape the whole app's feel via root CSS variables:
//   Shape  — global corner radius (clinical/sharp ↔ pill-soft)
//   Accent — brand hue (recolors primary, links, sidebar, focus rings)
//   Depth  — elevation language (flat enterprise ↔ floating consumer)
// Renders the host Tweaks panel and applies overrides to document.documentElement
// (inline props win over both light + dark stylesheet rules — theme-safe).

const VH_TWEAK_DEFAULTS = /*EDITMODE-BEGIN*/{
  "shape": "soft",
  "accent": "#0287c5",
  "depth": "soft",
  "surface": "neutral",
  "platform": "desktop",
  "type": "geist"
}/*EDITMODE-END*/;

// App shell platform: 'desktop' = sidebar + header; 'mobile' = phone shell
// (top app bar + bottom tab bar + drawer). The App reads the initial value from
// window.VH_TWEAK_DEFAULTS and live-updates via the 'tweakchange' event that
// setTweak fires — so flipping this here reshapes the whole app.
window.VH_TWEAK_DEFAULTS = VH_TWEAK_DEFAULTS;

// ── Shape: one variable cascades to every radius-* token ───────────────
const VH_RADIUS = { sharp: '0px', soft: null /* default 0.625rem */, round: '18px' };

// ── Accent: curated brand palettes. azure = default (no override) ──────
const VH_ACCENTS = {
  '#0287c5': null, // Azure — restore stylesheet defaults
  '#7c3aed': { primary:'#7c3aed', hover:'#6d28d9', active:'#5b21b6' }, // Violet
  '#059669': { primary:'#059669', hover:'#047857', active:'#065f46' }, // Emerald
  '#e11d48': { primary:'#e11d48', hover:'#be123c', active:'#9f1239' }, // Rose
  '#404040': { primary:'#404040', hover:'#262626', active:'#171717' }, // Graphite (mono)
  '#c98a1a': { primary:'#c98a1a', hover:'#b3760f', active:'#95620c' }, // Amber
};

// ── Surface: tint of the app shell/card/border scale. neutral = default
// (no override, restores the shadcn neutral stylesheet values). Each other
// surface carries its own light + dark value set since the tint has to sit
// at a different lightness in each theme.
const VH_SURFACES = {
  neutral: null,
  slate: {
    light: {
      background:'oklch(0.99 0.003 255)', card:'oklch(1 0 0)', popover:'oklch(1 0 0)',
      muted:'oklch(0.961 0.007 260)', 'muted-foreground':'oklch(0.51 0.02 260)',
      accent:'oklch(0.955 0.008 260)', border:'oklch(0.90 0.012 260)', input:'oklch(0.90 0.012 260)',
      'bg-base':'oklch(0.961 0.007 260)', 'bg-surface':'oklch(1 0 0)', 'bg-elevated':'oklch(1 0 0)',
      'bg-subtle':'oklch(0.975 0.005 260)', 'bg-hover':'oklch(0.955 0.008 260)',
      'border-strong':'oklch(0.83 0.02 260)', sidebar:'oklch(0.975 0.006 260)',
      'sidebar-border':'oklch(0.90 0.012 260)', 'sidebar-accent':'oklch(0.955 0.008 260)',
    },
    dark: {
      background:'oklch(0.16 0.012 260)', card:'oklch(0.21 0.012 260)', popover:'oklch(0.26 0.012 260)',
      muted:'oklch(0.26 0.012 260)', 'muted-foreground':'oklch(0.72 0.015 260)',
      accent:'oklch(0.28 0.014 260)', border:'oklch(1 0 0 / 0.12)', input:'oklch(1 0 0 / 0.16)',
      'bg-base':'oklch(0.16 0.012 260)', 'bg-surface':'oklch(0.21 0.012 260)', 'bg-elevated':'oklch(0.26 0.012 260)',
      'bg-subtle':'oklch(0.21 0.012 260)', 'bg-hover':'oklch(0.28 0.014 260)',
      'border-strong':'oklch(1 0 0 / 0.20)', sidebar:'oklch(0.19 0.012 260)',
      'sidebar-border':'oklch(1 0 0 / 0.12)', 'sidebar-accent':'oklch(0.28 0.014 260)',
    },
  },
  paper: {
    light: {
      background:'oklch(0.99 0.004 80)', card:'oklch(0.995 0.004 75)', popover:'oklch(0.995 0.004 75)',
      muted:'oklch(0.965 0.010 80)', 'muted-foreground':'oklch(0.50 0.02 75)',
      accent:'oklch(0.955 0.012 75)', border:'oklch(0.89 0.015 75)', input:'oklch(0.89 0.015 75)',
      'bg-base':'oklch(0.965 0.010 80)', 'bg-surface':'oklch(0.995 0.004 75)', 'bg-elevated':'oklch(0.995 0.004 75)',
      'bg-subtle':'oklch(0.975 0.008 78)', 'bg-hover':'oklch(0.955 0.012 75)',
      'border-strong':'oklch(0.82 0.02 75)', sidebar:'oklch(0.975 0.009 78)',
      'sidebar-border':'oklch(0.89 0.015 75)', 'sidebar-accent':'oklch(0.955 0.012 75)',
    },
    dark: {
      background:'oklch(0.155 0.006 70)', card:'oklch(0.205 0.007 65)', popover:'oklch(0.26 0.008 65)',
      muted:'oklch(0.26 0.008 65)', 'muted-foreground':'oklch(0.71 0.012 65)',
      accent:'oklch(0.28 0.01 65)', border:'oklch(1 0 0 / 0.10)', input:'oklch(1 0 0 / 0.14)',
      'bg-base':'oklch(0.155 0.006 70)', 'bg-surface':'oklch(0.205 0.007 65)', 'bg-elevated':'oklch(0.26 0.008 65)',
      'bg-subtle':'oklch(0.205 0.007 65)', 'bg-hover':'oklch(0.28 0.01 65)',
      'border-strong':'oklch(1 0 0 / 0.18)', sidebar:'oklch(0.185 0.007 68)',
      'sidebar-border':'oklch(1 0 0 / 0.10)', 'sidebar-accent':'oklch(0.28 0.01 65)',
    },
  },
  mono: {
    light: {
      background:'oklch(1 0 0)', card:'oklch(1 0 0)', popover:'oklch(1 0 0)',
      muted:'oklch(0.98 0 0)', 'muted-foreground':'oklch(0.50 0 0)',
      accent:'oklch(0.96 0 0)', border:'oklch(0.88 0 0)', input:'oklch(0.88 0 0)',
      'bg-base':'oklch(1 0 0)', 'bg-surface':'oklch(1 0 0)', 'bg-elevated':'oklch(1 0 0)',
      'bg-subtle':'oklch(0.97 0 0)', 'bg-hover':'oklch(0.96 0 0)',
      'border-strong':'oklch(0.80 0 0)', sidebar:'oklch(1 0 0)',
      'sidebar-border':'oklch(0.88 0 0)', 'sidebar-accent':'oklch(0.96 0 0)',
    },
    dark: {
      background:'oklch(0.10 0 0)', card:'oklch(0.10 0 0)', popover:'oklch(0.16 0 0)',
      muted:'oklch(0.16 0 0)', 'muted-foreground':'oklch(0.70 0 0)',
      accent:'oklch(0.18 0 0)', border:'oklch(1 0 0 / 0.14)', input:'oklch(1 0 0 / 0.18)',
      'bg-base':'oklch(0.10 0 0)', 'bg-surface':'oklch(0.10 0 0)', 'bg-elevated':'oklch(0.16 0 0)',
      'bg-subtle':'oklch(0.16 0 0)', 'bg-hover':'oklch(0.18 0 0)',
      'border-strong':'oklch(1 0 0 / 0.22)', sidebar:'oklch(0.07 0 0)',
      'sidebar-border':'oklch(1 0 0 / 0.14)', 'sidebar-accent':'oklch(0.18 0 0)',
    },
  },
};
const VH_SURFACE_KEYS = [
  '--background', '--card', '--popover', '--muted', '--muted-foreground',
  '--accent', '--border', '--input',
  '--bg-base', '--bg-surface', '--bg-elevated', '--bg-subtle', '--bg-hover',
  '--border-strong', '--sidebar', '--sidebar-border', '--sidebar-accent',
];

// ── Type: heading/UI font pairing. geist = default (no override) ──────
const VH_SYSTEM_STACK = '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif';
const VH_SERIF_STACK = 'Georgia, Cambria, "Times New Roman", Times, serif';
const VH_FONTS = {
  geist: null,
  system: { display: VH_SYSTEM_STACK, ui: VH_SYSTEM_STACK },
  'mono-head': { display: "'Geist Mono', 'SF Mono', 'JetBrains Mono', monospace", ui: "'Geist', " + VH_SYSTEM_STACK },
  'serif-head': { display: VH_SERIF_STACK, ui: "'Geist', " + VH_SYSTEM_STACK },
};

// ── Depth: elevation sets. soft = default (no override) ────────────────
const VH_DEPTH = {
  flat: { '--shadow-xs':'none', '--shadow-sm':'none', '--shadow-md':'0 1px 2px rgba(0,0,0,0.04)' },
  soft: null,
  lifted: {
    '--shadow-xs':'0 1px 3px rgba(0,0,0,0.08)',
    '--shadow-sm':'0 4px 12px -2px rgba(0,0,0,0.13), 0 2px 6px -2px rgba(0,0,0,0.08)',
    '--shadow-md':'0 14px 26px -6px rgba(0,0,0,0.17), 0 5px 10px -5px rgba(0,0,0,0.10)',
  },
};

// Every CSS var this layer may touch — anything not set this pass is removed,
// so flipping back to a default cleanly reverts to the stylesheet value.
const VH_KEYS = [
  '--radius',
  '--shadow-xs', '--shadow-sm', '--shadow-md',
  '--primary', '--primary-hover', '--primary-active', '--primary-subtle',
  '--ring', '--border-focus', '--sidebar-primary', '--sidebar-ring',
  '--fg-link', '--fg-link-hover',
  '--font-display', '--font-ui',
  ...VH_SURFACE_KEYS,
];

function vhComputeVars(t, isDark) {
  const out = {};
  const r = VH_RADIUS[t.shape];
  if (r) out['--radius'] = r;

  Object.assign(out, VH_DEPTH[t.depth] || {});

  const s = VH_SURFACES[t.surface];
  if (s) {
    const vals = isDark ? s.dark : s.light;
    Object.keys(vals).forEach((k) => { out['--' + k] = vals[k]; });
  }

  const f = VH_FONTS[t.type];
  if (f) { out['--font-display'] = f.display; out['--font-ui'] = f.ui; }

  const a = VH_ACCENTS[t.accent];
  if (a) {
    const subtle = `color-mix(in srgb, ${a.primary} 14%, transparent)`;
    Object.assign(out, {
      '--primary': a.primary, '--primary-hover': a.hover, '--primary-active': a.active,
      '--primary-subtle': subtle,
      '--ring': a.primary, '--border-focus': a.primary,
      '--sidebar-primary': a.primary, '--sidebar-ring': a.primary,
      '--fg-link': a.primary, '--fg-link-hover': a.hover,
    });
  }
  return out;
}

// ── Theme: named bundles of shape+accent+surface+type+depth, applied together.
// Built-ins plus user-saved custom combos (persisted in localStorage).
const VH_THEME_PRESETS = {
  Default: { shape: 'soft', accent: '#0287c5', surface: 'slate', type: 'geist', depth: 'soft' },
};
const VH_THEMES_KEY = 'vh-tweak-custom-themes';

function VitalHISTweaks() {
  const [t, setTweak] = useTweaks(VH_TWEAK_DEFAULTS);
  const [saved, setSaved] = React.useState(false);
  const saveTimer = React.useRef(null);
  const [customThemes, setCustomThemes] = React.useState(() => {
    try { return JSON.parse(localStorage.getItem(VH_THEMES_KEY)) || []; } catch (e) { return []; }
  });
  const [themeName, setThemeName] = React.useState('');

  // Highlight whichever preset/custom theme exactly matches the current knobs;
  // '' ("Custom") when the user has drifted from any saved combo.
  const themeSel = React.useMemo(() => {
    const all = { ...VH_THEME_PRESETS, ...Object.fromEntries(customThemes.map(c => [c.name, c.values])) };
    const keys = ['shape', 'accent', 'surface', 'type', 'depth'];
    return Object.keys(all).find((name) => keys.every((k) => all[name][k] === t[k])) || '';
  }, [t, customThemes]);

  const applyTheme = (name) => {
    if (!name) return;
    const bundle = VH_THEME_PRESETS[name] || (customThemes.find((c) => c.name === name) || {}).values;
    if (bundle) setTweak(bundle);
  };

  const saveTheme = () => {
    const name = themeName.trim();
    if (!name) return;
    const values = { shape: t.shape, accent: t.accent, surface: t.surface, type: t.type, depth: t.depth };
    setCustomThemes((prev) => {
      const next = [...prev.filter((c) => c.name !== name), { name, values }];
      localStorage.setItem(VH_THEMES_KEY, JSON.stringify(next));
      return next;
    });
    setThemeName('');
  };

  const deleteTheme = (name) => {
    setCustomThemes((prev) => {
      const next = prev.filter((c) => c.name !== name);
      localStorage.setItem(VH_THEMES_KEY, JSON.stringify(next));
      return next;
    });
  };

  React.useEffect(() => {
    // Both <html> (set by the early boot script + theme effect) and the app's
    // inner shell div carry [data-theme] — dark tokens come from a stylesheet
    // rule keyed on that exact attribute, which wins over an inherited inline
    // override from an ancestor (inline-on-ancestor beats nothing once a
    // closer element's own stylesheet rule targets it directly). So we must
    // set the override inline on EVERY element that carries [data-theme],
    // each using its OWN attribute value to decide light vs dark.
    const apply = () => {
      document.querySelectorAll('[data-theme]').forEach((root) => {
        const vars = vhComputeVars(t, root.getAttribute('data-theme') === 'dark');
        VH_KEYS.forEach(k => {
          if (k in vars) root.style.setProperty(k, vars[k]);
          else root.style.removeProperty(k);
        });
      });
    };
    apply();
    const mo = new MutationObserver(apply);
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'], subtree: true });
    return () => mo.disconnect();
  }, [t.shape, t.accent, t.depth, t.surface, t.type]);

  return (
    <TweaksPanel>
      <TweakSection label="Theme" />
      <TweakSelect label="Preset" value={themeSel}
        options={[{ value: '', label: 'Custom' },
          ...Object.keys(VH_THEME_PRESETS).map((n) => ({ value: n, label: n })),
          ...customThemes.map((c) => ({ value: c.name, label: c.name }))]}
        onChange={applyTheme} />
      <TweakText label="Save as" value={themeName} placeholder="Theme name"
        onChange={setThemeName} />
      <TweakButton label="Save current as theme" onClick={saveTheme} />
      {themeSel && !VH_THEME_PRESETS[themeSel] && (
        <TweakButton secondary label={`Delete "${themeSel}"`}
          onClick={() => deleteTheme(themeSel)} />
      )}

      <TweakSection label="Shape" />
      <TweakRadio label="Radius" value={t.shape}
        options={['sharp', 'soft', 'round']}
        onChange={(v) => setTweak('shape', v)} />

      <TweakSection label="Accent" />
      <TweakColor label="Brand" value={t.accent}
        options={['#0287c5', '#7c3aed', '#059669', '#e11d48', '#404040', '#c98a1a']}
        onChange={(v) => setTweak('accent', v)} />

      <TweakSection label="Depth" />
      <TweakRadio label="Elevation" value={t.depth}
        options={['flat', 'soft', 'lifted']}
        onChange={(v) => setTweak('depth', v)} />

      <TweakSection label="Surface" />
      <TweakRadio label="Tint" value={t.surface}
        options={['neutral', 'slate', 'paper', 'mono']}
        onChange={(v) => setTweak('surface', v)} />

      <TweakSection label="Type" />
      <TweakRadio label="Font" value={t.type}
        options={['geist', 'system', 'mono-head', 'serif-head']}
        onChange={(v) => setTweak('type', v)} />

      <TweakSection label="Platform" />
      <TweakRadio label="Shell" value={t.platform}
        options={['desktop', 'mobile']}
        onChange={(v) => setTweak('platform', v)} />

      <TweakSection label="Defaults" />
      <TweakButton label={saved ? '✓ Saved as default' : 'Save current as default'}
        onClick={() => {
          // Re-commit every current value so the host rewrites the whole
          // EDITMODE block on disk — this state becomes the new default.
          setTweak({ ...t });
          setSaved(true);
          window.clearTimeout(saveTimer.current);
          saveTimer.current = window.setTimeout(() => setSaved(false), 1800);
        }} />
    </TweaksPanel>
  );
}

window.VitalHISTweaks = VitalHISTweaks;
