# CHANGELOG

Scope of this pass: a targeted engineering audit and fix-set, plus an
application-wide visual redesign delivered through the shared stylesheet.
This is **not** a ground-up rewrite — the existing tech stack, routes, and
data model are preserved; the changes below are what was actually verified
and fixed, not a wishlist.

---

## Authentication (real bug fix)

- **Removed the hard-coded employee email.** `saurav@robomanthan.com` was
  the *only* address that received the `bescom_admin` role — every other
  `@robomanthan.com` address (hr@, admin@, manager@, etc.) already logged
  in successfully, but silently received **full admin** rights instead of
  BESCOM-only access. That's a privilege bug, not just a naming one.
- Role assignment now reads a `BESCOM_ONLY_EMAILS` environment variable
  (comma-separated list). No individual employee email is hard-coded in
  the source anymore. Any `@robomanthan.com` address not in that list gets
  full admin, matching the documented intent.
- Fixed a malformed `</body>` placement in `login.html` (the customer
  sign-in/sign-up modal markup was sitting outside `<body>`).

## Dashboard

- `weeklyReplacement` was a permanent stub returning `0`. It now sums real
  data from `damage_history` for the trailing 7 days, guarded so a fresh
  database (before that table exists) still returns `0` instead of
  crashing the `/dashboard` route.
- Fixed a NaN/undefined risk in `manageDashboard()`: stock/damaged totals
  are now coerced with `Number(...) || 0` before summing, so a null field
  can no longer turn the whole KPI into `NaN`.

## BESCOM module

- Added the missing validation that "damaged quantity cannot exceed total
  stock" — on both the `POST`/`PUT /bescom/components` routes (source of
  truth) and the Add/Edit Component form (instant feedback). Previously
  neither layer checked this.
- The `PUT` route's existing "total can't be less than issued + damaged"
  check now correctly considers a damaged-quantity change submitted in the
  same request, instead of only comparing against the old damaged value.

## Reports / PDF (the "boring PDF" fix)

- New `backend/pdfTheme.js`: shared PDFKit helpers (branded header band,
  KPI summary cards, bordered tables with shaded headers that repeat when
  a table spans multiple pages, footer with "Page X of Y" on every page).
- The main inventory PDF (`reportGenerator.js`) and the BESCOM PDF now
  both render through this shared theme, so they look like they come from
  the same product instead of two different one-off scripts.
- Both PDF generators were smoke-tested against sample data (generated,
  then text-extracted back out) to confirm they render correctly and the
  numbers match the input — not just "the code compiles."
- Excel exports (main report + BESCOM) got a matching visual pass: dark
  header row with white bold text, frozen header row, zebra striping.

## Global UI redesign

- Rewrote `frontend/style.css` as a single design system (CSS custom
  properties for color/spacing/shadow/radius, refined typography, cards,
  buttons, inputs, tables, modals, status-badge classes) used by every
  page. This was done as a **re-skin, not a restructure** — every selector
  that `script.js`/`bescom.js` already depends on still exists, so nothing
  that JS touches was broken; only the visual treatment changed.
- Added a slim secondary "module nav" strip (Dashboard / BESCOM / Reports)
  under the main header on the dashboard and BESCOM pages, correctly
  hidden for non-admins on the Reports link (mirrors the existing
  `reportsBtn` admin-only gating).
- Trimmed `bescom.css` — removed rules for kit/usage/tab UI that no longer
  exists after the earlier BESCOM simplification, and added styling for
  the `.bescom-hint`/`.bescom-optional` classes that were previously
  unstyled.
- Restyled `damaged-report.html`'s standalone stylesheet to match the same
  navy/blue palette instead of the old orange theme, without merging it
  into the shared stylesheet (it doesn't load `style.css`, so this avoids
  any selector collisions).

## What this pass did *not* cover

Given the size of this codebase (~9,000 lines across frontend/backend), a
few items from the original request weren't reached and should be treated
as open follow-ups rather than "done":

- A structural sidebar-nav rebuild of every page (the module-nav strip
  above is the safe, additive version of this; a true fixed sidebar would
  need care around every page's existing layout assumptions).
- A field-by-field audit of every remaining API call in `script.js`
  (~30 endpoints). The ones inspected in this pass (`/damagedProducts`,
  `/components`, `/myTransactions`, `/admin/summary`, `/dashboard`) were
  already consistent; the rest weren't individually re-verified.
- Search/filter functionality was reviewed by reading the code, not by
  running the app end-to-end against a live database.
- No new database migration was needed for anything fixed in this pass.

## Files touched

- `backend/server.js` — auth fix, BESCOM validation, BESCOM PDF/Excel
  report rewrite.
- `backend/reportData.js` — real `weeklyReplacement` calculation.
- `backend/reportGenerator.js` — PDF rewritten on the shared theme, Excel
  header styling.
- `backend/pdfTheme.js` — **new** shared PDF drawing helpers.
- `frontend/style.css` — full design-system rewrite.
- `frontend/bescom.css` — trimmed to match, dead rules removed.
- `frontend/bescom.js` — damaged-vs-total validation.
- `frontend/script.js` — dashboard NaN guard, module-nav admin gating.
- `frontend/index.html`, `frontend/bescom.html` — module-nav strip added.
- `frontend/login.html` — malformed `</body>` fixed.
- `frontend/damaged-report.css` — palette aligned with the rest of the app.
