# Changelog

All notable changes to this project are documented in this file.

Format: [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).
Versioning: [Semantic Versioning](https://semver.org/spec/v2.0.0.html),
policy defined in [docs/RELEASING.md](docs/RELEASING.md).

**Release status: no versioned release has been tagged yet.** The repository
has zero git tags as of 2026-11-13; versioning starts at `0.1.0` per
docs/RELEASING.md §2, and entries accumulate under `[Unreleased]` until the
first tag. Claims below carry evidence tags: `[RUN]` = executed locally with
a recorded exit code (roadmap/readiness reports), `[SRC]` = read from source
only, `[NOT TESTED]` = explicitly untested. A claim without a tag is
documentation-level (source-read).

## [Unreleased] — snapshot of 2026-11-13

Work staged on top of the upstream Medusa DTC Starter (attribution in
README). Detailed records: `openshop-master-roadmap.md`,
`openshop-global-launch-readiness-report.md`.

### Added

- **G2-G — real Stripe sandbox validation executed 2026-12-05, 6/6 PASS**
  `[RUN]`: against a real test-mode account (`livemode:false`), covering
  configuration, real `pi_…` authorize→capture, Stripe-originated signed
  webhook deliveries (verified, journaled once, deduplicated, no
  out-of-order regression), refund recorded on both sides, declining test
  card → `failed` with no order, and an induced-drift reconciliation report
  that moved no money. Full evidence: `docs/G2_SANDBOX_VALIDATION.md`.
  **Gate 3 moved FAIL → PASS (local, test-mode)**; live mode, 3DS/redirect
  and disputes/payouts remain `[NOT TESTED]`. Two findings recorded there:
  a reconciliation false-positive on captured payments (**fixed**, +2
  regression tests) and `charge.refunded` → `not_supported` in the pinned
  upstream Stripe adapter (**not fixed** — vendored dependency).
  **G16 + G2-G committed and pushed 2026-12-14 as `b95a2f4` (authorized);
  remote CI run 49295235132 green 3/3 with remote counts matching local
  (344) `[RUN]`.**
- **G16 — payment-provider extension seam** (committed `b95a2f4`, pushed
  2026-12-14): extension
  contract `docs/EXTENSIBILITY.md`, credential-free template
  `apps/backend/examples/extensions/example-pay/`, conformance harness,
  docs; `docs/G16_*.md` `[RUN: local battery 342 green before G2-G]`.

- Backup and tested restoration: `db-backup.js` / `db-restore.js` (pg_dump
  custom format, no-overwrite guards), 6-test restore drill, `docs/BACKUPS.md`
  `[RUN: migrate suite 8/8, exit 0]`.
- Production SEO foundation: canonical/OG metadata, sitemap, robots, and a
  build-time guard that rejects loopback `NEXT_PUBLIC_BASE_URL` in production
  builds `[RUN: guard observed rejecting exit 1, then passing with a public
  origin — G10-B]`.
- Merchant tax configuration path documented end-to-end (`docs/TAX.md`) with
  admin-API validation and actionable errors `[RUN]`.
- Development payment provider (test-only, simulated; refuses production
  without an explicit flag; no webhook surface) — `docs/PAYMENTS.md`
  `[RUN: 41 unit + 9 HTTP tests]`. **It does not satisfy the "real
  payments" launch gate** (see Known issues).
- Payment integration layer (G2, 2026-11-12): official
  `@medusajs/payment-stripe@2.21.2` provider (registers only when
  `STRIPE_API_KEY` is set — no simulator fallback in any code path),
  credential-free deterministic payment simulator `pp_sim-payment_default`
  (signed webhooks, integer minor-unit math, `simulated: true` stamps),
  provider-neutral webhook pipeline with insert-first journal dedup
  (duplicate 200 / in-flight 409 / out-of-order no-write / failure 500),
  reconciliation that never auto-charges, 13-check provider-neutral
  contract, payment config validation — `docs/PAYMENTS.md` §G2,
  `docs/G2_*.md` `[RUN: 313/313 local — 171 unit + 87 storefront + 47 HTTP
  (13 of them g2-payment) + 8 migrate, all exit 0]`. **The real Stripe
  sandbox run (G2-G) was BLOCKED/NOT TESTED at this snapshot — since
  executed 2026-12-05, 6/6 PASS (see the G2-G entry above and Known
  issues).**
- Deployment documentation from a tested clean installation:
  `docs/DEPLOYMENT.md`, `docs/UPGRADING.md` `[RUN: every step's exit code
  recorded]`.
- CI `integration` job (Postgres service, six pre-created and pre-migrated
  suite databases, HTTP + migration suites) — committed and pushed at G9
  (`9642f05`); locally replicated 34/34 (five suites, pre-G2) and 47/47
  (six suites, post-G2) `[RUN]`; **remotely verified green: run
  43197912861, all 3 jobs success, 2026-11-12 `[RUN — GitHub Actions
  API]`**.
- Release engineering (this stage, G10-C): `CHANGELOG.md` (this file),
  `docs/RELEASING.md` (versioning + support policy + pre-release checklist),
  root `package.json` `version` (`0.1.0`) and `license` (`MIT`) fields.
- Security advisories record and dependency overrides: `docs/SECURITY_ADVISORIES.md`
  (sharp, proxy-addr, grpc-js, body-parser, compression, follow-redirects,
  lodash, multer and others pinned via `pnpm-workspace.yaml` overrides)
  `[SRC]`.
- Community standards (G14, 2026-11-13): root `CODE_OF_CONDUCT.md`
  (Contributor Covenant 2.1; enforcement routed through the existing
  private channels in `SECURITY.md` — no contact address invented),
  linked from `README.md` (Contributing) and `CONTRIBUTING.md` (Ground
  rules); `docs/RELEASING.md` §6.7's last open checkbox closed.
  Docs-only: no code or test impact (roadmap §18); pushed as `a884fc3`,
  CI run 43429150272 green (3/3 jobs) `[SRC/RUN — GitHub Actions
  API]`.

### Fixed

- CI five-suite migration gap: the workflow now creates and pre-migrates
  **all six** HTTP-suite databases (sixth = `openshop_g2_payment`, added
  with G2); the pre-fix state was reproduced at
  15/34, exit 1 and the fixed state at 34/34, exit 0 (five suites, then
  47/47 with six) — **committed at G9 (`9642f05`), remote run green**
  `[RUN]`.
- `turbo.json` `build.outputs`: backend artifacts (`.medusa/**`) were never
  archived; a cache hit used to restore nothing (control-proven). Fixed with
  `.medusa/**`, `.next/**`, `dist/**` plus cache-dir exclusions —
  **committed at G9 (`9642f05`), remote run green** `[RUN: cache restore verified file-for-file against cache
  manifests]`.
- Root `build` script (`pnpm -r build`) bypassed Turborepo entirely, so the
  documented `pnpm run build` never hashed or cached anything; now
  `turbo build` — **committed at G9 (`9642f05`), remote run green** `[RUN]`.
- Frozen-install reproducibility caveat: one package under-extracted on a
  first pass (`@graphql-tools/utils`), corrected by
  `pnpm install --frozen-lockfile --force` `[RUN]` — root cause unresolved,
  mitigation documented in docs/RELEASING.md §7.
- G10-F: production audit reduced from 3 advisory records to **1** by the
  selector override `"glob@13.0.6": "^14.0.2"` (root `package.json` +
  `pnpm-workspace.yaml`, kept in sync) — clears `glob`
  GHSA-3g3m-2fjr-6pw4 and `minimatch` GHSA-g3hv-75wg-m249 (both via
  `@medusajs/cli`); validated in an isolated copy first, then the source
  tree (frozen install 0, builds/lint/tsc/tests all green) — **committed at G9 (`9642f05`), remote run green**
  `[RUN]`.
- G10-F: intermittent `rate-limit.spec.ts` failure root-caused and fixed
  in the test layer: the spec's 15 s shared rate-limit window expired
  during the runner's 19 s per-test database restore under full-suite
  load, turning test 3's expected 429 into 401 (failure reproduced once,
  full log preserved). Restructured so tests 1-3 use a 5-minute window and
  the expiry proof runs entirely inside one test; 1 regression unit test
  added (218 → 219 tests). No assertion removed, no timeout raised, no
  product code changed — **committed at G9 (`9642f05`), remote run green** `[RUN: 3 green probes post-fix]`.
- G10 (2026-12-17): store-page CLS 1.032/1.233/0.615 → ~0 and perf
  75/75/45 → 99/99/83 — first page of hits now server-rendered via
  `InstantSearchSSRProvider` `initialResults`; new non-client
  `modules/store/constants.ts` fixes a value imported from a `"use client"`
  module becoming an `undefined` client reference (`pagination.skip`
  backend error) `[RUN: 15 LH + 15 axe runs, all exit 0]`.
- G10: cart CLS 0.370/0.090 (+ intermittent 0.324) → **0.000 at all three
  widths** and LCP 3.7 s → 0.7 s by removing `cart/loading.tsx` — its
  1187 px skeleton streamed, then the 468 px real content swapped in
  post-paint and yanked the footer 719 px `[RUN: DOM-timeline +
  layout-shift capture, 3 confirming LH runs]`.
- G10: PDP perf 78/75/78 → 100/100/97, LCP 5.3/6.6/4.1 s → ~1.0 s (eager
  first-viewport images, `images.unoptimized: false` with sharp, cart page
  `Promise.all`); axe `nested-interactive` 12 → 0 (cart dropdown
  `PopoverButton as={Link}`) and `heading-order` 6 → 0 (accordion headers
  `asChild` + `<h2>`) — storefront per-run violations → 0, Lighthouse a11y
  98 → 100 `[RUN]`. Documented trade-offs (home simulated LCP vs unchanged
  real-browser LCP ~1.0 s, intentional cart SEO 63, upstream-Medusa admin
  findings) in `docs/G10_PERF_A11Y_EVIDENCE.md`; raw JSON in
  `docs/G10_ARTIFACTS.zip` — **committed at G10 (`ee3fe9f`), remote run
  green (50018465373)** `[RUN]`.

### Known issues (open at this snapshot)

- ~~**No validated real payment provider**~~ — **resolved for test mode at
  G2-G (2026-12-05): executed against a real Stripe test-mode account,
  6/6 PASS** `[RUN — evidence in docs/G2_SANDBOX_VALIDATION.md]`; the
  "real payments safely" gate moved **FAIL → PASS (local, test-mode)**.
  Still open `[NOT TESTED]`: **live mode**, 3DS/redirect flows, and G2-H
  settlement/disputes/payouts. Checkout with no credentials configured
  still runs on simulated/test providers by design.
- ~~No GitHub Actions run has ever executed remotely~~ — **resolved at
  G9 (2026-11-12): run 43197912861 green, all 3 jobs
  `[RUN — GitHub Actions API]`**.
- ~~`pnpm audit --prod`: **22 production instances / 21 records as of
  2026-12-14** `[RUN — exit 1]`~~ — **resolved at G13 (2026-12-14): the
  authorized overrides/bumps landed and both `pnpm audit --prod` and
  `pnpm audit` now report 0 records, exit 0** `[RUN — "No known
  vulnerabilities found"]`. The dated pre-remediation state is kept as
  history: **1 critical (`cross-spawn` GHSA-ghv9-86vm-4v8m) + 6 high +
  14 moderate + 1 low (`protobufjs`)**, all new upstream advisories
  published after the G10-F remediation against unchanged pins (full
  before/after tables and the yalc patch in
  `docs/SECURITY_ADVISORIES.md`, "G13 update"). History: 1 record as of
  G10-F (2026-11-09, the unfixable `deepmerge` low, which has since
  vanished from the feed) → 3 at the G10-E re-run (two moderates: `glob`
  GHSA-3g3m-2fjr-6pw4, `minimatch` GHSA-g3hv-75wg-m249) → back to 1 at
  G10-F → 22 at the 2026-12-14 G2-G follow-up → **0 at G13** → **4 on
  the 2026-12-17 re-run (1 critical `vite` GHSA-p4f5-76q4-ffq7 published
  2026-12-16 + 3 moderate `semver` GHSA-rfgr-cjwv-66j6 instances
  published 2026-12-15 — upstream feed drift against unchanged pins,
  none of G13's records reappeared) → 0 again the same day (G13
  follow-up: authorized `vite ^7.3.8` + `semver@^6.0.0`/`@^7.0.0`
  selector overrides, full battery 344/344)** `[RUN — both audits exit
  1 → exit 0]`. **CI's audit step stays non-blocking on branch pushes
  but is blocking on release tags — it passes, so the audit gate no
  longer blocks a release (the remaining RELEASING checklist items
  do).** `[RUN]`
- `@graphql-tools/utils` first-pass under-extraction on frozen install is
  **intermittent**: reproduced at G10-B (needed `--force`), **not**
  reproduced at G10-E (clean exit 0) — root cause unresolved, mitigation
  documented in docs/RELEASING.md §7 `[RUN]`.
- No N→N+1 upgrade test (single version only) `[NOT TESTED]`;
  reverse proxy/TLS/process manager `[NOT TESTED]`.

<!-- Link definitions -->
[Keep a Changelog]: https://keepachangelog.com/en/1.1.0/
[Semantic Versioning]: https://semver.org/spec/v2.0.0.html
