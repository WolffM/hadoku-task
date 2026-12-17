# hadoku-task

Pnpm monorepo publishing 3 packages to GitHub Packages (@wolffm scope).

## Packages

- @wolffm/task — main package. Frontend (mount/unmount), Worker (createTaskHandler), API handlers, CSS.
- @wolffm/themes — CSS variable themes, metadata, useTheme hook. Workspace dep of task.
- @wolffm/task-ui-components — shared React components (Modal, Toast, ThemePicker, Bento). Workspace dep of task + themes.

## Build

`pnpm run build:all` builds everything in dependency order.
Package build order: task-ui-components -> themes -> task.

Pre-commit hook runs typecheck, lint-staged, and the CSS/theme gate.

`pnpm run typecheck` is five programs, and every tracked `.ts`/`.tsx` belongs to one: the two workspace packages, `tsconfig.json` (`src`), `worker/tsconfig.json` (`worker/src`), `worker/tsconfig.test.json` (`worker/test`, with Node types) and `tsconfig.tooling.json` (`e2e/`, `dev/gallery`, the vite/playwright/tsup configs). A new top-level directory of TypeScript needs adding to one of them — esbuild, vite and Playwright all strip types without checking, so code outside every `include` is checked by nothing (#146: `worker/test` had 77 errors).

## Versions — CI's, never a commit's

**Never edit a version number.** `publish.yml` sets each changed package's version at publish time with `WolffM/hadoku-actions/next-version@v1`: one patch above the newest on the registry, written into the runner's workspace only and never committed back. The committed `version` fields are therefore stale by design. A committed version ABOVE the registry's newest is published as it stands — that is the one way to make a deliberate minor or major bump. The version is set BEFORE the builds, because `src/utils/version.ts` embeds package.json's version in the bundle.

## CI — what it does and does NOT cover

`ci.yml` runs **typecheck, lint and worker-tests** on `pull_request` AND on pushes to `main`. The push trigger exists because work here lands by direct push at least as often as by PR; before it, those commits were verified by nothing at all. On a push it is DETECTION, not prevention — the commit has already landed, so a failure is a red main to fix forward.

**The two test steps are gated by burn-in** (hadoku_site#720, since 2026-12-17). `lint` › Stylelint (suite `themes`) and `worker-tests` › Worker verify harnesses (suite `worker-verify`) run with `continue-on-error`, and the `report-tests` step after each (`gate: 'true'`, the step named in `outcomes`) is the job's verdict. A red step still fails the job, unless the run is on main and the fleet test store says every failure is of a test still in burn-in: new (not yet 5 passes in a row) or turned flaky on main. Those failures go to the run summary and ci-autofix's weekly batch instead. No answer from the store, a missing report, or a step that failed with no failed test (stylelint, a theme check, a crash) is red. A new test step needs both halves — `continue-on-error` without a line in `outcomes` is a red run that passes. `e2e.yml` is not gated: `report-e2e` fails the job on any failed test (hadoku-actions#18).

**The Playwright suite runs nightly, not on push** (`e2e.yml`, dispatched by hadoku_site's nightly-e2e; dispatch it by hand for a run on demand). Since 2026-11-25 (operator: heavy e2e off the mainline); before that ci.yml ran it on every push and PR. It runs the full suite (~220 tests) against the real local stack (task worker, preset stub, real prefs-api — `playwright.config.ts` starts it on kernel-picked free ports), and fails on a skip e2e.json's `e2eSkipAllow` does not name — so a stack that never came up is red, not a green run of skips. Every run picks its own ports, so parallel runs and a developer's `dev:api` on the same claw cannot collide (#114). A red spec now surfaces up to a day late — run `pnpm exec playwright test` before pushing frontend changes.

## Worktrees — bootstrap them, or the hook silently does nothing

Create one with **`node scripts/new-worktree.mjs <name>`**, never a bare `git worktree add`.

`core.hooksPath` is `.husky/_`, which husky generates during `pnpm install` and self-ignores (`.husky/_/.gitignore` is `*`). Only `.husky/pre-commit` is tracked, so a fresh worktree has no hook directory: git runs no hook and prints nothing. Every gate is skipped, so a broken commit is caught only by ci.yml after it landed.

`pnpm install` in the worktree fixes both halves — husky's `prepare` regenerates `.husky/_`, and the gates get their `node_modules`. Symlinking or resolving up to the main checkout's `node_modules` is NOT enough; it produces no `.husky/_`. The script does the install and then verifies the hook is actually live.

It also runs `build:packages`. `dist/` is gitignored, so a fresh worktree has none, and the pre-commit typecheck resolves `@wolffm/themes` and `@wolffm/task-ui-components` through their BUILT entrypoints — without the build the first commit dies on "has no exported member X" for an export sitting right there in source. A worktree that cannot pass its own gate is not bootstrapped.

## Colors

Read `themes/THEME_USAGE_GUIDE.md` before writing any styles. The rules:

- **A token names a semantic role, not a hue.** Light/dark is automatic — never branch on theme mode or `[data-theme]`.
- `<f>` ∈ `primary | success | warning | danger | neutral`. Every family has exactly six tokens: `--color-<f>`, `-dark`, `-bg`, `-hover`, `--color-on-<f>`, `--color-on-<f>-bg`. If a name isn't in that shape, it doesn't exist.
- **Filled button** → `bg-<f>` + `text-on-<f>`. **Tint badge** → `bg-<f>-bg` + `text-on-<f>-bg` (NOT `text-<f>` — that fails AA in most themes). **Body text** → `text-text`. **Card** → `bg-bg-card`. **Border** → `border-border`.
- **Never** `var(--color-x, #hex)` fallbacks, `text-white`/hex literals on a filled bg, or a hand-written `@theme` color block — import `@wolffm/themes/tailwind-colors.css` instead. Import `style.css` **unlayered** or every color resolves to nothing.
- Verify with `pnpm run lint:css` (runs the token/contrast/usage gates). Contracts: `docs/THEME_SYSTEM_RULES.md`.

### Theme editor (hadoku.me/task/editor)

Service tier and up. **Save commits straight to `main` and publishes** — it is the
normal way theme values change now, so expect `style(themes): theme editor — …`
commits you didn't make.

- The contract (AA pairs + token symmetry) lives once, in
  `themes/scripts/lib/contract.mjs` (`@wolffm/themes/contract`). `check-contrast.mjs`,
  the editor's live verdict and the save route all call it — change the rules there.
- The save route (`worker/src/routes/theme-editor.ts`) skips the pre-commit hook, so it
  re-does the hook's work: contract check, and values re-serialized (never copied from
  the request). It commits `themes/src/style.css` only — no version; publish.yml sets
  that. Pinned by `worker/test/theme-editor-verify.ts`.
- Locally the editor's GitHub is an in-memory repo (`worker/test/lib/fake-github.ts`),
  even with the real PAT bound — `dev:api` + vite serve it at `/editor.html`; inspect a
  "commit" at `:3001/__dev/github`.

## Dialogs and user feedback

**Never call `alert()`, `confirm()` or `prompt()`.** `no-alert` is an eslint ERROR, so
lint (which CI runs) is the gate.

A browser can be told to stop drawing them — Chrome offers "prevent this page from
creating additional dialogs" after a couple in a row, which is exactly what someone
deleting several boards gets shown. After that the calls return WITHOUT rendering:
`confirm()` gives `false`, `prompt()` gives `null`, `alert()` is a no-op. Anything
gated on one fails closed and silently, with no log and no way back short of clearing
the site's settings in Chrome. Board deletion was unreachable this way.

What to use instead:

- **Confirm a destructive action** -> `<ConfirmModal>` (`src/components/modals/`). It
  takes `boards`-style lists, so a bulk action is ONE dialog naming everything it will
  destroy, not N dialogs. `error` keeps the dialog open with the reason on a failure.
- **Report a foreground failure** (something the user is waiting on) -> a toast.
  Hooks take an injected `onError`; `App.reportOperationError` wires it to
  `showToast(msg, 'error', 5000)`. Never let a hook render or reach for a dialog.
- **Report a background sync failure** -> `onSyncError`, which already exists and is
  a different thing: the write already looked like it succeeded.
- **A dev tool with no React** -> click-again-to-confirm.

`Modal`'s Escape handling is stack-aware: only the top-most open dialog answers, which
is what makes a confirm nested inside another modal usable. Both listeners are live, so
without the stack one keypress closes both.

Specs that cover this pin BOTH halves: they run with the dialogs neutered the way the
browser neuters them, and fail if a native dialog is raised at all
(`e2e/board-delete-confirm.spec.ts`, `e2e/error-reporting.spec.ts`,
`e2e/board-bulk-delete.spec.ts`).

Note which failures actually reach the foreground path: every write here is optimistic
(localStorage first, server fire-and-forget), so a server refusal goes to `onSyncError`.
The foreground `catch` fires when the LOCAL write fails — a full quota, blocked site
data. That is what the specs inject.

## Icons

**Never render an emoji as an icon.** Platform emoji fonts draw the same codepoint
differently on every OS and no CSS can fix it, so icons come from the enforced registry
in `@wolffm/themes` (129 glyphs, artwork vendored from Lucide, ISC).

- React: `<Icon name="trash" />` from `@wolffm/themes`
- React, icons only: same `<Icon>` from `@wolffm/themes/icons/react`. The root barrel pulls
  `useTheme` -> `@wolffm/prefs-client` -> `zod`; this subpath pulls React and the registry and
  nothing else, so an app that only wants glyphs doesn't bundle the theming stack.
- Framework-free (Astro/Qwik/plain HTML): `getIconSvg('trash')` from `@wolffm/themes/icons`
  (zero external imports — keep it that way; never import React into `src/icons/index.ts`)
- Standalone page with no bundler: inline the SVG literally, sourced from the registry
- Import `@wolffm/themes/icons.css` next to `style.css`, **unlayered**, or icons render at the wrong size

Colour is yours to choose, but only through tokens — `bare` inherits `currentColor`,
`accent` paints the glyph `--color-<family>`, `tint`/`filled` put it in a tile. No raw
colour can pass through the API.

Verify with `pnpm run lint:icons` (`hadoku-check-icons .`). Each finding prints the
answer, e.g. `🗑️ → <Icon name="trash" />`. `hadoku-codemod-icons . --write` does the
mechanical cases.

**The gate is a worklist, not proof** — run the real build AND lint, and grep the BUILT
output for leftover pictographs. Several repos' builds do not typecheck, so lint is what
catches an undefined `<Icon>`.

**Convert mirrored pairs together.** `◀`/`▶`, `▼`/`▶`, `☀`/`☾` — the second of each is
often not `Extended_Pictographic`, so the gate flags one arm and says nothing about the
other. Converting only the flagged arm leaves an SVG beside a text glyph at a different
weight, which looks worse than leaving both. `◀`/`▶` additionally resolve two ways
(`$ambiguous` in `emoji-map.json`): a transport control beside `⏸` is `play`, but a
mirrored nav pair is `chevron-left`/`chevron-right`. The codemod refuses both glyphs.

Some emoji legitimately stay: text-only attributes (`<optgroup label>`, `title=`),
strings assigned to `.textContent`, CSS `content:`, and payloads bound for Discord,
GitHub issues or a terminal — those systems cannot render an SVG. Waive those with
`/* check-icons-disable-next-line */` and a reason.

## Exports (what hadoku-site consumes)

- `@wolffm/task/frontend` -> `mount(el, props)`, `unmount(el)` [src/app/entry.tsx]
- `@wolffm/task/worker` -> `createTaskHandler()` [worker/src/index.ts]
- `@wolffm/task/api` -> server handlers [src/server/index.ts]
- `@wolffm/task/style.css` -> CSS bundle [dist/style.css]

## Profiling / performance

- Cold-load profiler: `pnpm run profile` (authenticated, measures timing + API waterfall + duplicate requests, writes `.profiler/latest.json`).
- Full method, deeper techniques (CDP initiator stacks, render counts, simulated-KV server timing), regression guards, and the current baseline: `docs/PROFILING.md`. Start there whenever the ask is "profile" / "perf" / "why is it slow".

## Worker route groups load lazily

Cold isolates are task-api's typical request, and zod schemas built at module scope were most of
their CPU (#101). So root (`worker/src/index.ts`) mounts no group: each manifest row is a stub that
`import()`s its group on first use and forwards the request. `/health` loads no group at all.

- **Changed a route or a schema? Run `pnpm run gen:worker`.** It regenerates
  `worker/src/route-manifest.ts` (root's routing table) and `worker/src/openapi-spec.ts` (the
  bytes `/task/api/openapi.json` serves). `route-manifest-verify.ts` and `openapi-spec-verify.ts`
  fail until you do: an unlisted route is a 404, a stale spec describes an API that no longer
  exists. Row order is match precedence — group order is set in `route-groups.ts`.
- **The spec is built at build time, never per request** (`openapi-builder.ts`, #103). TenHands
  fetches it hourly; generated per request it loaded every group and cost 90–250 ms CPU.
- **Root must not statically import anything that builds a schema.** `cold-start-verify.mjs`
  pins it: a cold `/health` evaluates no group and no `schemas*.ts`, a core UI route never
  evaluates `schemas-agent.ts`.
- Schemas are split by who uses them (`schemas-common`, `-errors`, `-shares`, `-session`,
  `-preferences`, `-admin`, `-agent`, and `schemas.ts` for task/board entities). Import from the
  narrowest one; pulling `schemas-agent.ts` into a core group puts the agent schemas back on
  every board page.
- A group runs as its own app, so it gets root's `authContext` by hand-off (`forwardedAuth`) and
  its own copy of the error mapping. A group must not register middleware (the generator refuses).

## Trackers (a widget on any board)

Trackers (counters/values) are a widget any board can hold, beside its tasks;
there is no tracker board type (`mode = 'tracker'` was tried and removed by migration 0009 —
don't bring a board type back for a widget). Rows are keyed by board (`trackers`,
`tracker_entries`); every change is a row in `tracker_entries`, which is the history log.
Wife tier and up, checked on the CALLER in every route (`worker/src/routes/trackers.ts`);
board access resolves as for tasks, so a shared board shares its trackers. Unlike tasks there
is no localStorage mirror: the frontend (`src/components/trackers/`, `src/api/trackers.ts`)
calls the server and re-reads it, so an entry from another source (`source: 'button'`) shows up.

The UI is a strip of compact tiles above the lanes (`TrackerStrip`), added from the toolbar's
**Widget** button ("Add a widget" — the tracker form, since a tracker is the only widget).
Each tile's own button logs in one tap (+1 on a counter, Log on a value tracker); anywhere
else on the tile opens that tracker's detail (its history by day, undo, −1/set, rename,
delete). The open target is a real `<button>` layered UNDER the content and the action button
sits above it — two sibling buttons, never nested. Display helpers live in
`src/domain/trackerStats.ts`, which only the lazy chunk imports; `src/domain/trackers.ts` is
on the eager path, so keep it to types and the tier check. Board delete and account erase
cascade to both tables — a new table keyed by board must be added to `trackerDeletes`
(d1-storage) and `ERASED_TABLES` too. Proof: `worker/test/trackers-verify.ts`,
`e2e/tracker-widgets.spec.ts`.

The strip is a LAZY chunk (`LazyTrackerStrip.tsx`), and App mounts it only when GET /boards'
`trackerCount` (or the strip's own reported count) says the board has trackers, or while one
is being added — a board without trackers fetches neither the chunk nor `/trackers`. Inlined,
the tracker UI put /task over hadoku_site's `check:bundle-budgets` and the site silently kept
the old version (the updater's "Only green bumps land" step refuses an over-budget bump; the
task worker still updates, so the API ships without its UI). Splitting makes `index.js` a
facade over `entry-<hash>.js`; both the host and the chunk import that same URL, so there is
one copy of the app. A tab open across a deploy can lose the chunk, so the import sits under
an `ErrorBoundary` that offers a reload. Check the budget before pushing UI:
`node ../hadoku_site/scripts/perf/check-bundle-budgets.mjs --mf-dir=<dir holding task/> --child-apps=<task-only copy> --all`.

A physical button (later) binds to ONE tracker; the tracker detail is where its "Button"
section goes.

## Sequences (exercise library + a widget)

A sequence is a workout you play: exercise nodes in order, each a 5 s countdown (tick at
3/2/1, a go sound and "Go!" at 0 — never a 0) then a timer (timed) or a wait for "next"
(manual). Model: `worker/migrations/0010_sequences.sql`. Two route groups:

- **`library`** (`worker/src/routes/library.ts`): exercises, sequences, pictures, runs. **Guest
  tier and up, and NOT a storage group** — a guest has no boards (#107) but the library is keyed
  by userId, not a board. The app runs a guest as `public`, so the UI gates the library on the
  host's tier (`accountTier`, set in entry.tsx), not `userType`.
- **`sequences`** (`worker/src/routes/sequences.ts`): a library sequence on a board. Board storage,
  so member and up; a read-only grantee plays, but the run isn't logged on the board.

**Edits are new versions, deletes are soft, and pins never move by themselves.** A sequence
version pins each node's exercise version; a widget pins a sequence version and shows "update"
until its board's owner re-pins. So nobody's edit changes someone else's workout. Owner or admin
edits/deletes; anyone guest+ uses anything.

**Every node play is a row** in `sequence_run_nodes` (completed / skipped / rewound / stopped);
a repeat is a second row. `complete` = every position has a completed play. The worker fills in
the exercise from the run's pinned version, never from the client.

**Pictures go to cdn.hadoku.me under task's own `HADOKU_SERVICE_KEY`** (cdn-api's ingest is
friend+, which is why the worker forwards rather than the browser). Images only (the CDN also takes
audio), 5 MB, 30/day/person (`library_uploads`), and an exercise may only carry a key uploaded
here. The dev stack fakes the CDN in memory (`/__dev/cdn/<key>`); never point dev at the real one —
it is public. NOT dataplatform's data endpoint: that listener is tailnet-only and refuses proxied
requests, so a CF worker can't reach it. The upload goes through the `EDGE_ROUTER` service binding
(hadoku_site `workers/task-api/wrangler.toml`), never the global `fetch()`: a Worker's fetch to its
own zone skips every Worker route and lands on the zone origin, which answers 522. The dev fake
CDN can't show this; only prod can.

The player's clock is pure (`src/domain/sequencePlayer.ts`, proven by
`src/test/sequence-player-verify.ts`); the component only feeds it frames. The player, builders and
library are a lazy chunk (`LazySequences.tsx`); the tile lives in the widget strip's chunk.
Account erase keeps library items someone else's board or sequence depends on. Proof:
`worker/test/sequences-verify.ts`, `e2e/sequences.spec.ts`.

## MCP (agent task/calendar management)

- Remote, stateless Streamable-HTTP MCP at `/task/api/mcp` (live: `https://hadoku.me/task/api/mcp`).
- Source: `worker/src/mcp/` — `tools.ts` (transport-agnostic tool defs) + `handler.ts` (JSON-RPC handler), mounted (lazily imported) in `worker/src/index.ts`.
- Tools wrap the in-process `TaskHandlers`; scoped by `X-User-Key` (same auth as `/task/api/*`). Add a tool = add to `TOOLS` in `tools.ts`.
- Full docs: `docs/MCP.md`.

## Cross-Repo

- Publishes trigger `packages_updated` dispatch to WolffM/hadoku_site
- Depends on @wolffm/worker-utils (external)
- Sibling: ../hadoku_site/ (consumer of all packages)
- Mobile wrapper: hadoku-task-mobile repo

## Verification Rules

1. Never ask the user to verify — verify yourself first with tests or commands.
2. Never suggest "caching issue" — cache-bust and re-verify programmatically.
3. Do not declare work complete without evidence — grep, curl, or run a test.

## Dev Server

- `pnpm run dev:api` runs the REAL worker on :3001 (what vite proxies `/task/api` to) behind an
  edge-router shim, a stub automation-preset provider on :3002, and the REAL prefs-api worker on
  :3003 against a real sqlite D1. That is the stack for `pnpm dev`; e2e does not need it.

- **`playwright test` starts its own stack on free ports** (#114). `playwright.config.ts` picks a
  kernel-assigned port for each of `DEV_API_PORT`, `DEV_PROVIDER_PORT`, `DEV_PREFS_PORT` and
  `E2E_PORT` the environment leaves unset, then starts `dev-api.mjs` and vite on them; workers,
  vite's proxy and `e2e/helpers/{stack,prefs}.ts` all read the same vars. The helpers have no
  fallback port — they throw if loaded outside the config. A running `dev:api` or a parallel run
  on the same host therefore cannot collide with it. Pin all four to reuse servers you already
  have up (from THIS checkout — reuse cannot tell whose source answers).

- **Prefs are not mocked.** `@wolffm/prefs-client` defaults to `https://hadoku.me/prefs`; specs
  point it at the local prefs-api via `pointPrefsAtLocalStack()` (`e2e/helpers/prefs.ts`), which sets the
  `__HADOKU_PREFS_API_BASE__` global that `resolvePrefsApiBase()` in @wolffm/themes reads. Route
  mocking `/prefs/api/v1/*` is what hid the `useThemePrefsMigration` bug for months — the mock
  answered 404 for an unset row where the real worker answers 200 with `merged:{}`, and only the
  `task` row was ever mocked, so the `portfolio` row escaped to production. Don't reintroduce it.

- :3003 is hadoku_site's real `workers/prefs-api`, consumed as `@wolffm/e2e-harness/prefs-api`
  (bundled and published from the same commit, migrations included) — not a vendored copy,
  and not a sibling checkout, which CI can't have: hadoku_site is private and this repo holds
  no token for it. The nightly e2e (`e2e.yml`) starts this whole stack, so a spec that skips
  without it fails the run unless e2e.json's `e2eSkipAllow` names it.

- Test isolation is per-DEVICE: the SDK mints `hadoku_device_id` into localStorage, and each
  Playwright context is a fresh browser, so device-scoped prefs (theme, themeMode) can't collide
  across tests. USER-scoped values (displayName) are shared for the whole run.

- Serve from correct root so relative paths resolve.
- Use cache-busting query params when debugging.
- For JS-rendered content, verify final DOM output programmatically.

## Does NOT

- Use npm or yarn (pnpm only) — see .npmrc preinstall guard
- Track dist/ in git — all dist/ directories are gitignored (see .gitignore)
- Have unit tests — only E2E tests in e2e/ via Playwright (see playwright.config.ts)
- Use the name createFetchHandler — worker export is createTaskHandler() (see worker/src/index.ts)

## Auth & secrets (hadoku ecosystem)

- **Browser fetches** must hit `hadoku.me/{prefix}/*` via edge-router — NEVER `*.hadoku.me` direct subdomains. The `hadoku_session` cookie (`Domain=.hadoku.me`, 30d sliding) is set on `/auth` and resolved server-side by edge-router into `X-User-Key` for the backend. See `../hadoku_site/CLAUDE.md` for the rule.
- **Secrets**: vault-broker model. Local dev fetches via `.devvault.json` + `node ../hadoku_site/scripts/secrets/dev-vault.mjs -- <cmd>`. Production runtime is wired automatically (PM2 wrappers for tunnel apps; CF Worker secret bindings pushed by `python ../hadoku_site/scripts/administration.py cloudflare-secrets`). NEVER add `.env` files. See `../hadoku_site/docs/operations/SECRETS.md`.
- **The app has no session layer.** No handshake, no key entry, no tier from a URL, and it never writes `hadoku_session_id` / `hadoku_user_type` (the host's mf-loader owns them). Sign-in is hadoku.me/auth only; the worker trusts the edge-stamped `X-User-Id` + tier. Loading prefs must never write them (a per-session "migration" that did silently reset users' themes — `e2e/prefs-survive-new-session.spec.ts`).
- **Auth model**: 1:1 named user-keys. `/auth` accepts key + name; whoami returns the name. Admin endpoints `GET/POST/DELETE /session/admin/keys` manage the registry. See `../hadoku_site/docs/planning/next-work.md`.

## Vault — what your service-tier key can and can't do

This repo's vault key lives in `.devvault.local.json` at the repo root (gitignored, mode 0600). `dev-vault.mjs` reads it automatically. Per-key ACL is enforced as of 2026-05-04.

CAN do (no operator needed):

- `GET /api/secrets/status` — sealed/unlocked check
- `GET /api/secrets/get/:key` — fetch a value declared in this repo's `.devvault.json`
  (other repos' secrets return 403 — your key is scoped to THIS repo)
- `GET /api/secrets/acl/me` — see what your key is granted
- Verify with: `node ../hadoku_site/scripts/secrets/dev-vault.mjs --check`

CANNOT do (returns `403` — by design):

- Read secrets NOT in this repo's `.devvault.json`
- `POST /api/secrets/admin/set-many` — adding/changing secrets
- `POST /api/secrets/admin/lock` — sealing the vault
- `GET /api/secrets/list` — enumerating every secret name
- `GET /api/secrets/audit` — dead-key report

If your code reads a new `process.env.X` that isn't in `.devvault.json` yet:

1. Add the mapping to `.devvault.json` (commit-safe, no values).
2. Tell the operator: they grant the new entries via `key-acl-sync --repo ../<this-repo> --key <uuid> [--prune]`.
3. Re-run your dev command.

Operator-only operations (set / lock / audit / grant) use `HADOKU_ADMIN_KEY`. Don't try to escalate: service tier can't write, and there is no key list to add yourself to — auth resolves from the edge-router key registry, which only an admin can write.

Lost or rotating your key? Operator: `python scripts/administration.py key-generate --tier service --repo ../<repo> --name <your-name>-<repo>` then drop the new UUID in `.devvault.local.json`.

## Telemetry: where your app's data lives

What a visitor did is in monitoring-api's D1, readable with this repo's own
service key. Query it. Don't use Cloudflare Workers Logs (a normal
`wrangler login` can't read them), and don't ask the operator what a visitor
saw. If the log can't answer, add telemetry.

```sh
K=$(node -p "require('./.devvault.local.json').key")
curl -s -A "Mozilla/5.0 hadoku-agent" -H "X-User-Key: $K" -H "X-Hadoku-Install: $(cat ~/.config/hadoku/install-id 2>/dev/null)" \
  "https://hadoku.me/health/api/logs/query?path=/task&since=2026-10-27T00:00:00Z&limit=200"
```

- Events your code posts go to `service_events`: `POST /health/api/telemetry`
  with `context.service: "task"`, read back with
  `GET /health/api/service-events?service=task`. Not `console.log`.
  Browser events: POST to your own `/task/api/*` route and relay from
  the backend, which holds the key.
- Only finished requests that reach the edge are logged. A UI app's page
  is served by GitHub Pages, so only its `/task/api/*` calls show up; a
  tunnel app's whole prefix does.
- `user_id c8c59a87-f8af-4da7-9c99-d9e536b3fca8` is the daily automated tour
  (~09:2x UTC), not a visitor.

Params, write format, caveats: `../hadoku_site/docs/child-apps/TELEMETRY.md`.
