---
name: vitalhis-design
description: Use this skill to generate well-branded interfaces and assets for VitalHIS, a healthcare scheduling and practice management application built on the shadcn/ui design language (Neutral base + Blue primary). Contains essential design guidelines, colors, type, fonts, assets, and UI kit components for prototyping or production work.
user-invocable: true
---

Read the README.md file within this skill, and explore the other available files.

If creating visual artifacts (slides, mocks, throwaway prototypes, etc), copy assets out and create static HTML files for the user to view. If working on production code, you can copy assets and read the rules here to become an expert in designing with this brand.

Key files to read first:
- `README.md` — full brand guidelines, visual foundations, copy rules, iconography
- `colors_and_type.css` — all CSS custom properties (import or copy into your project)
- `assets/logo-mark.svg` — ECG-signal mark, black tile (for light backgrounds)
- `assets/logo-mark-white.svg` — ECG-signal mark, white tile (for dark backgrounds)
- `ui_kits/vitalhis_app/index.html` — interactive UI kit; open in browser to explore screens
- `ui_kits/vitalhis_app/shared.jsx` — reusable React components (Icon, Badge, Button, Avatar, StatCard, etc.)

Design principles to follow:
1. shadcn/ui design language — Neutral gray base with a Clockify Blue primary (`#0287c5` light / `#03a9f4` dark). Blue drives primary buttons, links, focus rings, and the active sidebar item.
2. Geist for all text (display + UI); Geist Mono for code/numbers. No serif.
3. Feather Icons at 1.75px stroke — never emoji, never filled icons.
4. Minimal animation (150–200ms ease transitions only).
5. Status colors (green/amber/red/blue) for appointment/invoice statuses only.
6. shadcn surfaces: `rounded-md` (8px) controls, `rounded-xl` (12px) cards with a subtle border + soft shadow. No gradients. Keep both light and dark themes.

If the user invokes this skill without any other guidance, ask them what they want to build or design, ask some questions, and act as an expert designer who outputs HTML artifacts _or_ production code, depending on the need.
