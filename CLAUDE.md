# CLAUDE.md

Guidance for working in this repository.

## What this is

**Ledger** — a static, offline-friendly **local-first** invoicing PWA with no build step.
It runs directly from static files and is deployed to GitHub Pages. Currency and number
formatting are India-focused (`en-IN` / INR) but the tax label, rate and currency are
user-configurable.

It is used by **multiple users**. Data is stored on each user's device by default;
connecting a GitHub repo for cloud sync is **optional** and per-user. Do not make changes
that assume a single user, hardcode any one user's repo/credentials, or that require a
connection for core functionality.

## Architecture

No framework, no bundler, no dependencies. ES modules with top-level `await`. The app is a
hash-routed SPA:

- `index.html` — app shell (sidebar, bottom nav, `<main id="view">`) + PWA scaffolding.
  Styling is a hand-written stylesheet (`assets/ledger.css`); there is **no Tailwind and
  no compiled CSS**. `assets/theme.js` (dark/light) and `assets/drawer.js` (bottom-sheet
  drawers) are small helpers loaded as plain scripts.
- `app.js` — the entry module and hash router. Maps `#/…` routes to view modules, mounts
  them into `#view`, applies the onboarding gate (see below), drives the sync-status pill,
  and registers the service worker (auto-reloads once when a new SW takes control).
- `lib/` — logic modules (see "Key modules").
- `views/` — one `render(root, hash)` module per route: `dashboard`, `invoices`, `editor`,
  `invoice-detail`, `clients`, `client-detail`, `items`, `payments`, `reports`,
  `settings`, plus onboarding views `welcome` and `setup`.
- `sw.js` — service worker. **Network-first for same-origin GETs** (fresh app on every
  reload, cache as offline fallback); cross-origin (GitHub API) goes straight to network.
  `install` calls `skipWaiting`; `activate` deletes old caches and claims clients. It also
  answers a `{type:'version'}` message with its `CACHE` name so Settings can show the live
  SW version.
- `manifest.webmanifest`, `icons/` — PWA install metadata and SVG icons.
- `data.json` — legacy seed/reference data (the live seed now lives in `lib/store.js`).

## Data model & storage

The app is **local-first**. Two independent flags drive behavior:

- **`onboarded`** (meta flag in IndexedDB) — whether the user has finished setup, either by
  connecting a repo *or* choosing device-only mode. The router gate in `app.js` sends
  users to `#/welcome` until they are onboarded. Existing connected installs are migrated
  to onboarded.
- **`connected`** (`secure.hasConnection()`) — whether a GitHub repo is configured. This
  only controls **cloud sync**, never access to features.

Storage:

- **Device-only (default):** all data lives in IndexedDB (`ledger-db`, via `lib/db.js`)
  with object stores `settings`, `clients`, `items`, `invoices` (keyed by `number`),
  `meta`, and `outbox`. On first run `lib/store.js` seeds sample data and persists it.
  `lib/store.js` keeps an in-memory cache so views can read synchronously; writes update
  the cache, persist to IndexedDB, and notify the sync outbox.
- **Connected (optional):** data is mirrored to a **private GitHub repo** via the GitHub
  Contents API as a small set of JSON files:
  - `settings.json`, `clients.json`, `items.json`
  - `invoices/<FY>.json` — one file per financial year (FY label from `fyOf`).

  There are **no** per-invoice files or index/balances files — a whole year is one file.

**Sync engine (`lib/sync.js`):** store writes mark repo files dirty in an outbox; a
debounced uploader (`flush`) commits each dirty file via `repo.writeJson` (tracking the
blob `sha`). `pull` reads the repo files back into the store. Conflict resolution is
**last-write-wins** (on 409/422, refetch the `sha` and retry on next flush). `initialSync`
on first connect pulls, then pushes all local data up if the repo is empty. All sync
operations are **no-ops when not connected**, so device-only mode never touches the
network.

**Connection secrets (`lib/secure.js`):** repo + branch + encrypted token live in a
**separate** IndexedDB (`ledger-secure`, `kv` store). The token is encrypted with AES-GCM
using a **non-extractable** Web Crypto key before storage — it is never displayed again,
only replaced.

## Key modules in `lib/`

- `store.js` — in-memory cache + IndexedDB persistence; the seed; pub/sub (`subscribe`);
  reads (`settings`, `clients`, `items`, `invoices`, `clientById`, `invoiceByNumber`);
  writes (`upsert*`, `remove*`, `saveSettings`) that also notify the outbox via `onWrite`.
  State transitions: `connect`, `disconnect` (drop sync, keep data + onboarding),
  `completeOnboarding` (device-only finish), `signOut` (clear connection + onboarding,
  keep local data), `clearData`, `resetApp`, `applyRemote`.
- `db.js` — thin IndexedDB wrapper (`get/getAll/put/del/clear/bulkPut`, `getMeta/setMeta`,
  `wipe`).
- `secure.js` — encrypted connection/token store (`saveConnection`, `getConnection`,
  `hasConnection`, `clearConnection`, `wipe`).
- `sync.js` — outbox + uploader + puller; status pub/sub (`onStatus`, `getStatus`,
  `pending`).
- `repo.js` — GitHub Contents API (`readJson`, `writeJson`, `listDir`, `checkRepo`).
- `domain.js` — invoice math and analytics: `paidOf`, `balanceOf`, `computeTotals`,
  `nextInvoiceNumber`, `stats`, `partyBalances`, `aging`, `revenueByFy`, `topClients`,
  `invoicesUsingItem`, `clientDues`.
- `format.js` — `money`/`amount` (INR), dates (`fmtDate`, `dayMon`), `fyOf`, `esc`
  (HTML-escape), `formatNumber` (invoice-number tokens), `invoiceStatus`.
- `invoice-template.js` — `DEFAULT_TEMPLATE` and `printInvoice` for print/PDF.
- `version.js` — `APP_VERSION`, the single source of truth for the build version shown in
  Settings. Keep it in lock-step with the `sw.js` `CACHE` constant.

## Layout / CSS notes

- `assets/ledger.css` is the single stylesheet; mobile-first with a `min-width: 900px`
  desktop layout (sidebar grid). `.main` (the `#view`) is the shared content column:
  `width: 100%` + `max-width: 960px` + `margin: 0 auto`. The explicit `width: 100%` is
  **required** — `.main` is a grid item and auto inline margins would otherwise shrink it
  to its content, making data-light pages narrower than data-heavy ones. The editor opts
  wider via `body.editing .main { max-width: 1200px }`; onboarding is full-bleed.

## Conventions

- Keep the framework-free, ES-module style. Build markup as template-literal strings, then
  wire up listeners via `root.querySelector` / `document.getElementById` after injecting
  `innerHTML`. Reuse the `lib/` modules rather than re-implementing logic in views.
- Amounts go through the shared `money`/`amount` Intl formatters (INR).
- Views are pure `render(root, hash)` functions; they read from `store` synchronously and
  re-render on `store.subscribe`.

## Hard rules (do not break)

- **No build tools or dependencies.** Never introduce a bundler, npm packages, a package
  manager, or a build step. This stays plain static files (HTML + ES modules + CSS).
- **Keep it local-first.** Device-only mode must remain fully functional. Never gate core
  features behind a GitHub connection; `connected()` may only guard *sync*.
- **Always bump the service-worker cache.** Any change to a cached asset requires bumping
  the `CACHE` constant (`ledger-vN`) in `sw.js`, or clients serve stale files. Bump
  `APP_VERSION` in `lib/version.js` to match so the Settings footer reflects the deploy.
- **Always escape untrusted strings.** Never inject user- or data-supplied values into
  HTML without `esc` (`lib/format.js`).
- **Never weaken the token security model.** Keep the AES-GCM, non-extractable Web Crypto
  key storage. Never display the stored token or make it extractable; it can only be
  replaced.

## Testing

There is no build/test/lint tooling and no automated tests. The app works in a normal
browser tab (serve the folder — the service worker does not work over `file://`).
`node --check <file>` catches syntax errors quickly. Final verification is done against the
live GitHub Pages deployment after pushing to `master`.

When testing stale-data issues, remember an old service worker + old caches + IndexedDB can
mask changes — use DevTools → Application → **Clear site data** and unregister the SW to
reset. The Settings footer shows both `APP_VERSION` and the live SW cache version (green ✓
when they match) to confirm a reload actually landed.

## Known issues / TODOs

- Invoice numbering (`nextInvoiceNumber`) derives the next number from existing invoices
  via the configured format; the number stays user-editable, so a manual duplicate is
  possible.
- A save marks the year's `invoices/<FY>.json` dirty and uploads the whole file; a failed
  flush retries on the next write or when back online.

## Deployment

`.github/workflows/static.yml` deploys the whole repo to GitHub Pages on push to `master`
(or manual dispatch). No build step — the repo root is the site.
