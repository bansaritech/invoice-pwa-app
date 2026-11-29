# Ledger

A static, offline-friendly **local-first invoicing PWA** — create GST-ready invoices,
track payments, and see who owes you, with no build step and no server. Currency and
number formatting are India-focused (`en-IN` / INR), but the tax label, rate and currency
are configurable.

It runs directly from static files and is deployed to GitHub Pages. Data is stored **on
your device** by default; connecting a GitHub repository for cloud sync/backup is
entirely optional.

## Highlights

- **Local-first.** All data lives in the browser's IndexedDB. The app works fully offline
  and without any account.
- **Optional cloud sync.** Connect a private GitHub repo to back up and sync your data
  across devices. You can skip this during setup and connect later (or never) from
  **Settings → Data source**.
- **No build tools.** Plain static files: HTML + ES modules + CSS. No bundler, no npm, no
  dependencies.
- **Installable PWA.** Install to your home screen / dock; it updates automatically when a
  new version is deployed.
- **GST-ready invoices** with per-item or per-invoice tax, discounts, custom numbering,
  branding (logo, app icon, payment QR) and a customizable print/PDF template.

## Running it

There is no build step — the repo root *is* the site.

- **Locally:** serve the folder over HTTP (e.g. `python3 -m http.server`) and open it. The
  service worker does not work over `file://`.
- **Deployed:** GitHub Pages serves the repo root. The included
  `.github/workflows/static.yml` deploys the whole repo on push to `master` (or manual
  dispatch). Enable Pages from **Settings → Pages**, selecting the branch and `/ (root)`.

Quick syntax check while hacking: `node --check app.js` (and likewise for files in `lib/`
and `views/`).

## Data & storage

- **Device-only (default):** parties/clients, items, settings and invoices are kept in
  IndexedDB (`ledger-db`). First run seeds sample data you can clear or edit.
- **Connected (optional):** data is mirrored to a **private GitHub repo** via the GitHub
  Contents API as a small set of JSON files: `settings.json`, `clients.json`,
  `items.json`, and one `invoices/<FY>.json` per financial year. Writes are debounced and
  pushed from a local outbox; pulls merge the repo copy back in. Conflict resolution is
  last-write-wins.

The repository and branch are stored in a separate IndexedDB (`ledger-secure`). The access
token is encrypted with AES-GCM using a **non-extractable** Web Crypto key before storage —
it is never displayed again and can only be replaced.

### Token security

Use a fine-grained, repository-scoped GitHub token with **Contents: Read and write**.
An installed web app cannot offer the same secret protection as an OS keychain: JavaScript
served by this origin can access the encrypted value. Keep the site trusted, use the
minimum permission, and rotate/revoke the token if the device or repository is compromised.

## Project layout

```
index.html              markup + PWA scaffolding
app.js                  hash router; mounts views; onboarding gate; sync status; SW registration
sw.js                   service worker (network-first for same-origin GETs; versioned cache)
manifest.webmanifest    PWA install metadata
data.json               legacy seed/reference data
assets/                 ledger.css, theme.js, drawer.js
lib/                    store.js, db.js, secure.js, sync.js, repo.js, domain.js,
                        format.js, invoice-template.js, version.js
views/                  one render(root) module per route (dashboard, invoices, clients,
                        items, payments, reports, editor, settings, setup, welcome, …)
icons/                  SVG app icons
```

## Contributing

See [CLAUDE.md](./CLAUDE.md) for architecture details and the project's hard rules (no
build tools, always bump the service-worker cache version, always escape untrusted
strings, never weaken the token security model).
