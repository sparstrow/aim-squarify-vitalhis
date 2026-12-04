# Auth & Onboarding

Source: `ui_kits/vitalhis_app/auth.html`, `AuthScreens.jsx`, `Onboarding.jsx`.

## Overview

The signed-out experience: sign in, create account, and a 4-step workspace
setup wizard that ends by handing off into the main app (`index.html`).

## Screens & states

### Sign in (`SignInScreen`)

Split-screen shell (`AuthShell`): form on the left, dark brand panel on the
right. Email + password fields, "Forgot?" link, primary Sign-in button
(→ `onboard1`, i.e. every sign-in in this prototype routes straight into
onboarding — there's no "already onboarded" branch), an "or continue with"
divider, Google/Microsoft SSO buttons, and a "Single sign-on (SAML) →" link.
Footer: "New to VitalHIS? Create an account".

### Create account (`CreateAccountScreen`)

Same shell. SSO buttons first, then Full name / Work email / Password
fields, primary "Create account" button (→ `onboard1`), Terms/Privacy
footnote, "Already have an account? Sign in" link.

### Brand panel (`BrandPanel`)

Dark decorative right pane used by both auth screens: eyebrow line, headline
("Every patient, appointment, and invoice — in one place."), subtext, 3 quick
stats (Clinic-ready in minutes / PHIPA compliant / Free Core tier), a small
"Appointment booked · APT-1043" toast, and a mocked "Today's schedule" card
preview (3 sample appointments) — purely illustrative, not live data.

### Onboarding wizard (`OnboardingScreen`, 4 steps + Done)

A shared `Wizard` shell (wordmark header + "Sign out" link, a `Stepper`
progress row, content, footer nav) wraps each step.

1. **Organization** (`Step1`) — clinic logo upload (UI only), clinic name,
   country/province/currency selects, business address, a note about adding
   more locations later under Locations, a "PHIPA-compliant — data hosted in
   Canada" trust badge. All fields have demo `defaultValue`s pre-filled.
2. **Clinic type** (`Step2`) — a 3-column grid of 9 clinic types (Pediatric
   Therapy, Physiotherapy/Rehab, Dental, Chiropractic, Mental Health &
   Counseling, General/Family Practice, Orthopedic, Optometry, Other), each
   with an icon and short description. Selecting one updates a "Modules for
   `<clinic type>`" panel below showing the 5 **core modules** every
   workspace gets (Scheduling & Appointments, Walk-ins, Client Intake,
   Billing & Invoicing, Reports) plus that clinic type's **specialty
   modules** (e.g. Pediatric Therapy → Therapy Plans, Progress Notes, Parent
   Portal).
3. **Plan** (`Step3`) — 3 plan cards: **Core** (Free forever — the universal
   base), **Growth** ($59/provider/mo — adds the selected clinic type's
   modules + multi-location, marked "Most popular"), **Enterprise** (Custom —
   multiple specialties, dedicated environment, SSO/SAML, dedicated
   solution engineer). Each lists included features and a select button.
4. **Invite team** (`Step4`) — add teammates by email + role
   (Admin/Accounting/Therapist-Clinician/Front Desk) to a running list
   (avatar generated from the email's local-part); removable; "Skip for now"
   or "Finish setup" both proceed to Done.

### Done (`DoneScreen`)

Confirmation ("Your workspace is ready") with a big check mark, and a link
that opens the real app (`index.html`) or goes "Back to start" (sign in).

## Data model

Onboarding state (`ctx`) is **in-memory only**, held by whatever hosts
`OnboardingScreen`/`AuthScreens` (not shown in the read files here, but
passed as `ctx`/`setCtx` props): `{ clinicType, plan, invites: [{email,
role}] }`. Nothing from Steps 1–4 is sent anywhere or persisted — refreshing
mid-wizard loses all progress.

## Business rules worth carrying into a backend

- **Core tier is universal and free**; specialty modules unlock per the
  selected `clinicType`, and only from **Growth** plan and above (per the
  product's positioning documented in the root `README.md`).
- Plan selection is informational in the prototype — no billing integration.
- Clinic-type → module mapping (`CLINIC_TYPES[i].modules`) is the seed for a
  real entitlements system once plans/modules are backed by subscriptions.

## Backend / build notes

- Needs real authentication: email/password with hashing + sessions, Google/
  Microsoft OAuth, and SAML SSO for enterprise customers (buttons exist,
  wired to nothing).
- Needs real account/workspace provisioning: clinic profile, address,
  currency, and the chosen clinic type persisted against a workspace/tenant
  record before the user ever reaches the main app.
- Needs plan/billing integration (Stripe or similar) for Growth/Enterprise.
- Needs a team-invite system: pending invites, invite emails, expiry, and a
  claim flow for invitees to set their own password/join the workspace.
- "Sign in" currently always routes to onboarding — a real app needs a
  branch for existing, already-onboarded users to go straight into
  `index.html` at their last screen/theme (which `index.html` already
  persists via `vitalhis_screen`/`vitalhis_theme`).
