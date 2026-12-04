# Forms

Source: `ui_kits/vitalhis_app/pages/Forms.jsx`, `FormsKit.jsx`,
`FormBuilder.jsx`, `FormFieldRender.jsx` · Routes: `forms` (library),
`forms.templates`, `forms.submissions`.

## Overview

A drag-and-drop form builder for intake, clinical, consent, screening, and
survey forms, plus a template gallery and a submissions inbox.

## Screens & states

### Library (`Library`, default view)

Stat row: Total forms, Published, Drafts, Total submissions. Tabs: All /
Published / Drafts. Search box, Filter button. Table: form (icon, name,
description), category badge, status badge, submission count, updated date,
row overflow menu (Edit / Duplicate / Delete). "Create form" opens the
**Template Picker modal** (same card grid as the Templates page, in a modal).

### Templates (`Templates`)

Card grid of starting points (`FORM_TEMPLATES`): Blank form, New patient
intake, Clinical assessment, Consent form, Screening questionnaire, Feedback
survey — each shows its category, field count, and opens the Builder
pre-populated with that template's fields.

### Submissions (`Submissions`)

Static table: patient (avatar+name), form name, submitted date/time, status
badge (Completed/Pending), chevron. Backed by a hardcoded `SUBMISSIONS` array
in `Forms.jsx` — **separate from, and not linked to,** the Clients feature's
own intake-submission model (`CLIENT_INTAKE`, see `clients/README.md`). A
real backend should unify these into one submissions table.

### Form Builder (`FormBuilder`)

Opened full-area (replaces the Library) when creating or editing a form.

- **Toolbar**: Back to Forms, editable form-name inline input, status badge +
  question count, Build/Preview mode toggle, device toggle (desktop/tablet/
  mobile, preview mode only), save indicator, Publish button.
- **Build mode**:
  - **Palette** (left) — searchable, grouped by category (Basic, Choice, Date
    & time, Clinical, Upload & sign, Layout); click or drag-and-drop a field
    type onto the canvas.
  - **Canvas** (center) — form header card (name/description/category, click
    to edit form-level settings) + flowing field cards; drag the handle to
    reorder (computes an insertion index from pointer position); each field
    card shows a live non-interactive preview (`FieldPreview mode="build"`);
    hover reveals duplicate/delete; supports full/half/third width so fields
    can sit side by side.
  - **Inspector** (right) — no selection: form name/description/category +
    summary stats (question count, required count). Field selected: label
    editor, help text, type-specific properties (placeholder, rows, unit,
    options editor for choice types, rating star count, scale min/max/labels,
    vitals measurement picker, file accept types, table columns/rows), width,
    required toggle, and **conditional logic** (show this field only when
    another field is/isn't a given value).
- **Preview mode** (`FormPreview`) — renders the form as a fillable document
  at the chosen device width, actually interactive (typing/selecting updates
  local state) and **respects conditional visibility** live; footer has
  "Save draft"/"Submit" (both decorative).

### Field type registry (`FIELD_TYPES`, `FormsKit.jsx`)

| Category | Types |
| --- | --- |
| Basic | Short text, Paragraph, Number, Email, Phone, Address |
| Choice | Dropdown, Single choice (radio), Checkboxes, Yes/No, Rating (stars), Linear scale |
| Date & time | Date, Time, Date & time |
| Clinical | Vital signs (BP/HR/Temp/SpO₂/RR/Weight), Pain scale (0–10 with color), Body diagram, Diagnosis (ICD-10/SNOMED lookup — UI only, no real lookup), Medications (table), Allergies |
| Upload & sign | File upload, Image, Signature (draw pad — visual only, no capture) |
| Layout | Heading, Text block, Section, Divider, Table |

Every non-layout field shares a base shape:
```
{ id, type, label, help, required, width: full|half|third,
  conditional: { enabled, fieldId, op: eq|neq, value },
  ...type-specific props from FIELD_TYPES[type].defaults() }
```

### Form record

```
{ id, name, desc, category: Intake|Clinical|Consent|Screening|Survey|Administrative,
  status: draft|published, updated, submissions (count), fields: Field[] }
```

## Interactions & business rules

- Conditional logic: a field only renders (in Preview) if its target field's
  current value matches (`eq`) or doesn't match (`neq`) a configured value —
  evaluated client-side against in-memory preview state only.
- Duplicating/deleting a form works from the Library row menu; duplicating a
  field works from the canvas card or the inspector.
- Publishing just flips `status` to `published` — no versioning, no
  "republish with changes" distinction from a first publish.

## Persistence

`localStorage` key **`vitalhis_forms_v1`** — the full forms array, seeded
from `SAMPLE_FORMS` in `FormsKit.jsx` (5 realistic sample forms: New patient
intake, MSK physical assessment, Procedure consent, PHQ-9 depression screen,
Visit feedback).

## Backend / build notes

- Needs a real **submissions** store: who submitted, when, against which
  form version, with answers keyed by field id — and this should likely be
  the same store that feeds the Clients profile's "Forms" tab (currently two
  separate, unrelated datasets — see `clients/README.md`).
- Signature and file-upload fields are visual placeholders only; need real
  capture/storage (and probably a signature library, e.g. drawn-canvas → PNG).
- Diagnosis field wants a real ICD-10/SNOMED lookup service.
- Conditional-logic evaluation needs to move server-side too if forms are
  ever rendered/validated outside this React app (e.g. a patient-facing
  portal).
- Form versioning: once a published form has submissions, edits probably
  shouldn't silently rewrite historical submissions' field definitions —
  worth designing a version/snapshot strategy.
