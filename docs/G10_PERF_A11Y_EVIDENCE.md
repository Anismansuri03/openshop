# G10 — Performance / Accessibility / Responsive Evidence

**Date:** 2026-12-17 · **Milestone:** G10 (roadmap §2 row G10) · **Gate:** 8
("Storefront/admin accessible and responsive") · **Status:** PASS (local,
storefront scope) · **Commit:** `ee3fe9f` pushed to main 2026-12-17 ·
**Remote CI:** [run 50018465373](https://github.com/Anismansuri03/openshop/actions/runs/50018465373)
`success`, 3/3 jobs (integration + checks 22.22.0 + checks 24)

All numbers below come from recorded runs with exit codes; nothing is
estimated. Raw Lighthouse/axe JSON for every run is preserved in
`docs/G10_ARTIFACTS.zip` (see §7).

---

## 1. Scope and instance

Per the roadmap G10 row: *Lighthouse/axe runs at 3 mobile/desktop widths on an
isolated instance; fix significant findings; recorded scores/traces + fixed
keyboard/contrast issues.*

| Item | Value |
| --- | --- |
| Instance | Isolated: fresh DB `openshop_g10_perf`, Medusa backend `:9000`, storefront production build `:8000` (build 10) |
| Widths | mobile 360×740 (dpr 2), tablet 768×1024 (dpr 2), desktop 1368×768 (dpr 1) |
| Pages | `/dk`, `/dk/store`, `/dk/products/t-shirt`, `/dk/cart`, admin `/app` |
| Lighthouse driver | `%TEMP%\opencode\g10-tools\lh.js` — Lighthouse v13.8 node API, system Edge headless, `throttlingMethod: simulate`, categories performance/accessibility/best-practices/seo |
| axe driver | `axe.js` — axe-core via Playwright, `--login` flow for admin |
| Baseline | `out-before/` (pre-G10 source, same drivers/widths/instance shape) |
| Final | `out/` (build 10) |
| First after-run + variance probes | `out-run1/` |

## 2. Run counts and exit codes

| Matrix | Runs | Exit codes | Bogus results |
| --- | --- | --- | --- |
| Lighthouse (final, idle host) | 15 | **15/15 = 0** | **0** (every `finalUrl` is a real `http://localhost…` URL) |
| axe (final) | 15 | **15/15 = 0** | 0 |
| Confirmation runs (cart CLS fix ×3, home-desktop variance ×2, cart reruns ×2) | 7 | 7/7 = 0 | 0 |

**Validation rule (learned the hard way, recorded in the stage log):**
Lighthouse exits 0 even when the page fails to load. Every result file is
sanity-checked for `chrome-error://chromewebdata/` before it is used. A first
"final" matrix was caught bogus this way (an overnight machine reboot had
killed both servers), discarded, and the whole matrix re-run.

## 3. Lighthouse before → after (perf score / CLS / LCP)

| Page-mode | perf before → after | CLS before → after | LCP before → after |
| --- | --- | --- | --- |
| home-mobile | 93 → **87** | 0.001 → 0.000 | 3.3s → 3.7s *(see §5a)* |
| home-tablet | 75 → **90** | 0.000 → 0.000 | 11.4s → 3.6s |
| home-desktop | 93 → **76** | 0.000 → 0.000 | 1.0s → 3.7s *(see §5a)* |
| store-mobile | 75 → **99** | 1.032 → 0.001 | 0.7s → 0.9s |
| store-tablet | 75 → **99** | 1.233 → 0.001 | 0.7s → 0.8s |
| store-desktop | 45 → **83** | 0.615 → 0.000 | 10.0s → 2.4s |
| pdp-mobile | 78 → **100** | 0.000 → 0.001 | 5.3s → 1.0s |
| pdp-tablet | 75 → **100** | 0.000 → 0.000 | 6.6s → 1.0s |
| pdp-desktop | 78 → **97** | 0.000 → 0.000 | 4.1s → 1.1s |
| cart-mobile | 100 → **99** | 0.000 → 0.000 | 0.9s → 0.7s |
| cart-tablet | 71 → **99** | 0.370 → **0.000** | 3.7s → **0.7s** |
| cart-desktop | 75 → **96** | 0.090 → **0.000** | 3.7s → **0.7s** |
| admin-mobile | 72 → 71 | 0.033 → 0.033 | 10.1s → 10.2s |
| admin-tablet | 64 → 70 | 0.008 → 0.000 | 11.8s → 11.8s |
| admin-desktop | 66 → 56 | 0.000 → 0.005 | 11.8s → 11.8s |

All other categories (a11y/best-practices/seo): storefront **100/100/100**
throughout after G10 (a11y was 98 on store/pdp before); cart **seo 63 → 63 is
intentional** (§5b); admin 93/96/90 unchanged (upstream).

Final-run TBT (idle host, ms): home 177/69/124 · store 136/114/148 ·
pdp 83/76/56 · cart 114/106/145 · admin 228/271/369 (m/t/d).

## 4. axe before → after

Per-run violation totals:

| Page | before (m/t/d) | after (m/t/d) |
| --- | --- | --- |
| home | 1 / 1 / 1 | **0 / 0 / 0** |
| store | 2 / 2 / 2 | **0 / 0 / 0** |
| pdp | 2 / 2 / 2 | **0 / 0 / 0** |
| cart | 1 / 1 / 1 | **0 / 0 / 0** |
| admin | 9 / 9 / 9 | 9 / 9 / 9 (upstream, untouched) |

Rule-level totals (all pages combined, before → after):

| Rule | Impact | before → after |
| --- | --- | --- |
| `nested-interactive` | serious | **12 → 0 FIXED** |
| `heading-order` | moderate | **6 → 0 FIXED** |
| `color-contrast` | serious | 3 → 3 (admin only, upstream Medusa) |
| `label-title-only` | serious | 6 → 6 (admin only) |
| `landmark-one-main` | moderate | 3 → 3 (admin only) |
| `region` | moderate | 15 → 15 (admin only) |

## 5. Findings

### 5a. Fixed

1. **Store CLS 1.032/1.233/0.615 → ~0** — store page rendered skeletons
   client-side; fixed by server-fetching the first page of hits and passing it
   through `InstantSearchSSRProvider` (`initialResults`). A related bug: a
   value imported from a `"use client"` module into a server component becomes
   a client reference evaluating to `undefined`, silently dropping
   `hitsPerPage` (backend error `pagination.skip required`) — fixed with a
   non-client `src/modules/store/constants.ts`.
2. **Cart CLS 0.370/0.090 (+ intermittent 0.324) → 0.000 at all widths, LCP
   3.7s → 0.7s** — root cause was `cart/loading.tsx`: its 1187px-tall items
   skeleton streamed with the footer, then the 468px real content swapped in
   after first paint and yanked the footer up 719px. Captured with a
   Playwright DOM-timeline + layout-shift source dump (reproduced 1 load in 4;
   the before-run's 0.370 had the identical footer signature). Removing the
   Suspense boundary sends complete HTML (40,843 B, 0 `animate-pulse`, 0
   `<template>` in `<main>`). 3 confirming LH runs: CLS 0.000, LCP ~800ms.
3. **PDP perf 78/75/78 → 100/100/97, LCP 5.3/6.6/4.1s → ~1.0s** — eager
   first-viewport images, `images.unoptimized: false` (sharp 0.35.5), cart
   page `Promise.all` parallelization.
4. **axe nested-interactive 12 → 0** — cart-dropdown `PopoverButton as={Link}`
   (a link was nested inside a button).
5. **axe heading-order 6 → 0** — both Radix accordion headers rendered `h3`
   under an `h2`; fixed with `asChild` + `<h2>`.
6. **Lighthouse a11y store/pdp 98 → 100** (consequence of 4+5).

### 5b. Documented, not fixed (deliberate)

1. **Home perf 93/75/93 → 87/90/76 with simulated LCP → ~3.7s** — eager
   first-viewport images + `<link rel="preload">` (from `priority`) start
   image fetches at ~80ms and delay fonts; Lighthouse's lantern model then
   puts the final LCP candidate (hero `<h1>`) on a font-dependent simulated
   critical path. **Real-browser LCP is unchanged:** a Playwright run recorded
   the real LCP entry at **1008ms** (Maison link) with `h1` opacity 1 at
   300ms. Variant B (`loading="eager"` without `priority`) was measured and
   rejected — LCP stayed 3.6–3.8s *and* perf fell to 53–63; variant A was
   restored and the trade-off is commented in
   `modules/products/components/thumbnail/index.tsx`. Tablet LCP 11.4s → 3.7s
   is a genuine improvement either way.
2. **Cart seo 63** — `robots.txt` disallows `/cart` (G11 SEO policy).
   Intentional; not a regression (identical in the before-run).
3. **Admin perf 71/70/56 + 9 axe violations/run** — the Medusa admin
   dashboard is upstream code, untouched by G10. Scores fluctuate run to run
   (66 → 43 → 56 across attempts on the same build); recorded as variance,
   not patched.

### 5c. Host incidents (recorded, corrected)

1. **Bogus matrix** — machine reboot killed both servers between the LH and
   axe matrices; Lighthouse exited 0 on `chrome-error://` pages. Caught by
   finalUrl sanity check before anything was recorded; discarded; re-run.
2. **CPU contention** — an intermediate matrix ran while a background game
   process burned ~5 CPU cores (system load 41–57%), inflating
   TBT/main-thread-dependent scores (home-desktop 62). With user approval the
   game was closed and **the LH matrix was re-run on an idle host (5–16%
   CPU)**; only those numbers are recorded in §3. axe results are
   CPU-insensitive and stand from the earlier run.

## 6. Verification on the final state (all exit 0)

| Check | Result |
| --- | --- |
| `tsc --noEmit` (storefront) | 0 |
| `next lint` | 0 (only the 2 pre-existing `exhaustive-deps` warnings) |
| `vitest run` | **95/95 passed** (9 files) |
| HTTP: home/store/pdp/cart + admin | 200, 200, 200, 200, 200 |
| Cart SSR sanity | 40,843 B, 0 skeleton markers (post-fix) |
| Store SSR sanity | 109,745 B, first page of hits server-rendered |

## 7. Artifacts

- **`docs/G10_ARTIFACTS.zip`** — byte-exact raw JSON as produced by the
  drivers: `out-before/` (30 files, baseline), `out/` (30 files, final
  matrix), `out-run1/` (41 files, first after-run + B-variant + variance
  probes), plus the driver/debug scripts (`lh.js`, `axe.js`, `compare.js`,
  `drill.js`, `lh-trace.js`, `lcp-debug.js`, `img-debug.js`, `cls-debug.js`,
  `dom-timeline.js`, `cart-children.js`) for reproducibility.
- Working copies at run time: `%TEMP%\opencode\g10-tools\`.
- Instance harness (backend/storefront/build/DB launchers) stayed in
  `%TEMP%\opencode\g10-*.js`; the isolated DB `openshop_g10_perf` was dropped
  at teardown and ports 8000/9000 confirmed free.

## 8. Limitations (what this evidence does NOT claim)

- **Automated only.** axe-core covers a ruleset, not a human accessibility
  review (keyboard walkthrough, screen readers, cognitive load). The roadmap's
  separate accessibility pass is still open.
- **Local lab measurements.** The committed state was verified green by
  remote CI (run 50018465373, `success`, 3/3 jobs, 2026-12-17), but CI runs
  build/lint/test only — it does not run Lighthouse/axe, so every score here
  remains a local-lab measurement. No field/lab data from
  real devices or real networks; Lighthouse numbers are simulated-throttling
  estimates (hence §5a's real-browser measurement for the contested LCP).
- **Admin excluded** from the PASS — upstream Medusa findings stay visible in
  §4/§5b rather than patched.
- One build (10), one seeded catalogue, one locale path (`/dk`); run-to-run
  variance is visible in `out-run1/` and documented in §5b/§5c.
