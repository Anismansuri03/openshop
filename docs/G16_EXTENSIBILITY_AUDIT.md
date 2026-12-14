# G16 — Extensibility Audit (read-only)

Date: 2026-11-14
Status: Phase 1 deliverable of G16 (Third-Party Extensibility Proof)
Method: read-only inspection of the pinned Medusa 2.21.2 payment stack and
the OpenShop backend/storefront. No files were modified, no services were
started, no databases were touched. Every claim below cites a file and line.

Scope question this audit answers: **what exactly must an independent
developer touch to add a payment provider, and which of those touchpoints
are OpenShop extension seams versus upstream Medusa contracts versus
provider-specific code?**

---

## 1. Scope and method

Examined:

- Upstream (read-only, pinned `@medusajs/*@2.21.2` in the pnpm store):
  `IPaymentProvider`, `AbstractPaymentProvider`, the payment module's
  provider loader, and `moduleProviderLoader`.
- Backend registration and lifecycle: `medusa-config.ts`,
  `src/lib/payment-webhooks.ts`, `src/lib/payment-reconcile.ts`,
  `src/api/webhooks/[provider]/route.ts`, `src/api/middlewares.ts`,
  `src/config/validate-env.ts`, `src/modules/payment-events`,
  `src/modules/payment-contract`, `src/modules/sim-payment`,
  `src/modules/dev-payment`, `src/migration-scripts/initial-data-seed.ts`.
- Storefront: `src/lib/constants.tsx`, `src/lib/data/payment.ts`,
  `src/modules/checkout/components/payment`,
  `payment-container`, `payment-button`, `payment-wrapper`,
  `src/modules/order/components/payment-details`,
  `src/app/api/payment-return/route.ts`.
- Test/build placement: `tsconfig.json`, `jest.config.js`,
  `scripts/run-jest.js`, `integration-tests/http/g2-payment.spec.ts`.

Not examined (out of scope for this audit): admin UI widgets, cart/order
workflows beyond the payment entry points, and any code outside
`apps/backend` and `apps/storefront`.

---

## 2. The registration trace (boot time)

Step by step, with the exact code that performs each step.

### 2.1 `medusa-config.ts` assembles the provider list

`apps/backend/medusa-config.ts:55-93` builds one array:

```ts
const paymentProviders: Array<{ resolve: string; id: string; options?: Record<string, unknown> }> = [
  { resolve: "./src/modules/dev-payment", id: "default" },
  { resolve: "./src/modules/sim-payment",  id: "default", options: { webhookSecret: ... } },
]
if (process.env.STRIPE_API_KEY) {
  paymentProviders.push({ resolve: "@medusajs/payment-stripe", id: "stripe", options: { apiKey, webhookSecret } })
}
```

The array is passed as `options.providers` to the payment module entry
(`medusa-config.ts:114-120`, `resolve: "@medusajs/medusa/payment"`).
Registration is therefore **explicit and credential-driven**: a provider
joins the list only when its config entry exists. There is no dynamic
discovery of provider folders at boot (this matters for Phase 2's design
decision, see section 7).

### 2.2 The upstream loader resolves, imports, validates, registers

`node_modules/.pnpm/@medusajs+payment@2.21.2.../dist/loaders/providers.js`
(for reference, the same logic exists in `@medusajs/modules-sdk`
`dist/loaders/module-provider-loader.js:15-61`, which the payment loader
delegates to):

1. `resolveFromProject(normalizedPath)` — `@medusajs/utils`
   `dist/common/resolve-from-project.js:17`: resolves relative paths from
   `process.cwd()` (the backend app directory when running `medusa develop`,
   `medusa build`, or jest). A `resolve` of `./src/modules/<name>` or a bare
   package specifier (`@medusajs/payment-stripe`) both work.
2. Dynamic import; the module's **default export** is required to expose a
   `services` array — otherwise the loader throws
   (`module-provider-loader.js:38-39`: "doesn't seem to have a main service
   exported"). This is the upstream module contract; OpenShop's provider
   modules satisfy it with `export default { services: [X] }`
   (`src/modules/sim-payment/index.ts:30-32`, `src/modules/dev-payment/index.ts:24-26`).
3. For each service class: `await service.validateOptions?.(provider.options)`
   runs **eagerly at boot** (`module-provider-loader.js:43`) — the single
   place a provider can refuse to start (this is where the simulator's
   production refusal lives, `sim-payment-provider.ts:373-399`).
4. The class is registered in the container as an awilix scoped factory:
   `new service(cradle, provider.options)`
   (`module-provider-loader.js:54-55`), and the provider row is upserted
   into the `payment_providers` table. Providers present in the DB but no
   longer registered are disabled (`is_enabled: false`), never deleted.

### 2.3 The container key

`providers.js:45`:

```js
const key = `pp_${klass.identifier}${pluginOptions.id ? `_${pluginOptions.id}` : ""}`
```

`klass.identifier` is the **static** `identifier` on the class
(`sim-payment-provider.ts:360` → `"sim-payment"`; Stripe's module uses
`"stripe"`). The `id` from the config entry is appended. Resulting keys in
this repository today:

| Config entry | Static identifier | Container / provider id |
| --- | --- | --- |
| `dev-payment` + `id: "default"` | `dev-payment` | `pp_dev-payment_default` |
| `sim-payment` + `id: "default"` | `sim-payment` | `pp_sim-payment_default` |
| `@medusajs/payment-stripe` + `id: "stripe"` | `stripe` | `pp_stripe_stripe` |
| (always registered by the module) | — | `pp_system_default` |

The loader also always registers `pp_system_default` (the "manual payment"
provider), so a deployment always has at least one provider.

### 2.4 Env validation at startup

`src/config/validate-env.ts:98-173` runs before any module boots
(from `medusa-config.ts:9-22`) and enforces per-provider rules:

- Stripe: `STRIPE_MODE` must be `test`/`live`; a live key outside
  production is a hard error; live key with `STRIPE_MODE != "live"` is a
  hard error; `STRIPE_API_KEY` without `STRIPE_WEBHOOK_SECRET` is a hard
  error; secret/mode without a key are warnings ("will not register").
- Simulator: `SIM_PAYMENT_WEBHOOK_SECRET` length rules; required when
  `ENABLE_SIM_PAYMENT_PROVIDER=true` in production.

Messages name variables, never values. **Classification note:** this file
is an OpenShop-owned file with per-provider rule blocks — a new provider
with credentials would add an additive rule block here (see section 6).

### 2.5 Region availability

`src/migration-scripts/initial-data-seed.ts:140` seeds regions with
`payment_providers: ["pp_system_default"]`. A third-party provider becomes
purchasable in a region only when its `pp_*` id is added to that region's
provider list (via the admin API/store region update — no code change, a
data operation). The storefront then discovers it generically:
`GET /store/payment-providers?region_id` (`src/lib/data/payment.ts:16-26`).

---

## 3. The payment-completion trace (request time)

### 3.1 Checkout (storefront, provider-neutral in the happy path)

1. `listCartPaymentMethods(regionId)` returns the region's providers
   (`src/lib/data/payment.ts`), sorted by id, rendered by
   `src/modules/checkout/components/payment/index.tsx:145-163`:
   Stripe-like ids get `StripePaymentContainer` (mounts the Stripe
   `PaymentElement`), **every other id gets the generic
   `PaymentContainer`** — which falls back to the raw provider id for the
   title (`payment-container/index.tsx:50`) and shows the test badge only
   for `isTestPayment` ids.
2. Session creation: `setPaymentMethod` initiates a session immediately
   only for Stripe-like ids (`payment/index.tsx:45-53`); for any other
   selected provider the session is created in `handleSubmit`
   (`payment/index.tsx:87-91`) via
   `POST /store/payment-collections/:id/payment-sessions {provider_id}` —
   a provider-neutral store route. The session's `provider_id` is the
   container key (`pp_<identifier>_<id>`).
3. The payment button dispatches on provider family
   (`payment-button/index.tsx:30-45`):

   - `isStripeLike` → `StripePaymentButton` (Stripe.js confirm + redirect
     return URL),
   - `isTestPayment` (system/dev/sim) → `ManualTestPaymentButton`
     (place order directly),
   - **default → `<Button disabled>Select a payment method</Button>`.**

   This default branch is the first **boundary gap**: an unknown provider
   id reaches a permanently disabled button (section 6).
4. `PaymentWrapper` (`payment-wrapper/index.tsx:26-48`) wraps children in
   Stripe.js only for Stripe-like sessions; unknown providers pass
   through untouched (safe).

### 3.2 Order placement and capture (backend, provider-neutral)

`placeOrder` runs Medusa's `processPaymentWorkflow`-family flows: the
payment session's provider is dispatched through the payment module's
official provider service (`paymentProviderService_`), which calls
`authorizePayment` / `capturePayment` on the registered class. Nothing in
OpenShop's routes, workflows, or subscribers branches on provider id for
this path (verified by grep: no `pp_` or `provider_id` branching in
`src/workflows`, `src/subscribers`, `src/api/store`).

### 3.3 Webhooks (`POST /webhooks/:provider`)

`src/api/webhooks/[provider]/route.ts` is a thin adapter over
`handlePaymentWebhook` (`src/lib/payment-webhooks.ts:162+`), five stages:

1. **Verify** — requires `req.rawBody` (enabled by
   `src/api/middlewares.ts:60-65`, `preserveRawBody: true` for
   `/webhooks/*`); resolves the public path segment through the
   `WEBHOOK_PROVIDERS` allowlist (`payment-webhooks.ts:81-84`, entries
   `"sim-payment"` and `stripe`); then calls
   `paymentModule.getWebhookActionAndData({ provider, payload: { data,
   rawData, headers } })` — signature verification happens **inside the
   provider**. Unknown segment → 404; unregistered provider id → 404;
   signature failure → 400 (mapped by `mapProviderVerificationError`,
   `payment-webhooks.ts:108-145`, which documents the exact error-class
   contract a provider must obey: `UNAUTHORIZED`/`INVALID_DATA`/
   `UNEXPECTED_STATE` → 400, `NOT_FOUND` → 404, plain "Unable to retrieve
   the payment provider" → 404, `/constructWebhookEvent|signature/` → 400,
   anything else → 500 — never an acknowledgment).
2. **Extract** — event id from the verified body only.
3. **Reserve** — insert-first journal row in `payment-events`
   (`src/modules/payment-events/service.ts:125` `reserveWebhookEvent`),
   the dedup barrier; duplicates answer 200 without reprocessing; an
   in-flight reservation answers 409.
4. **Apply** — unless the action is in `NON_APPLIED_ACTIONS`
   (`payment-webhooks.ts:68-75`: `NOT_SUPPORTED`, `CANCELED`, `FAILED`,
   `REQUIRES_MORE`, `PENDING_AUTHORIZATION`, `PENDING`), the
   `processPaymentWorkflow` runs.
5. **Finalize** — journal marked processed/failed.

### 3.4 Reconciliation (provider-neutral)

`src/lib/payment-reconcile.ts` calls **only** `getPaymentStatus` through
the payment module's own provider-dispatch path
(`paymentProviderService_.getStatus`), classifies
`in_sync | status_mismatch | capture_mismatch | amount_mismatch |
provider_error`, and journals every run. It never captures, authorizes,
or refunds. Provider id is read structurally
(`payment-reconcile.ts:188`) — no per-provider code. Exposed at
`src/api/admin/payments/[payment_id]/reconcile/route.ts`.

---

## 4. The upstream contracts (Medusa-owned)

These are **upstream dependencies pinned at 2.21.2**, not OpenShop
extension seams. They must be treated as versioned contracts: OpenShop
does not own them and cannot change them.

| Contract | Location | Contents |
| --- | --- | --- |
| `IPaymentProvider` | `@medusajs/types/dist/payment/provider.d.ts:384` | Required: `getIdentifier`, `initiatePayment`, `updatePayment`, `deletePayment`, `authorizePayment`, `capturePayment`, `refundPayment`, `retrievePayment`, `cancelPayment`, `getPaymentStatus`, `getWebhookActionAndData`. Optional since 2.5+: account-holder / payment-method methods. `WebhookActionResult` (`provider.d.ts:374-383`) is the discriminated `{ action, data? }` return. |
| `AbstractPaymentProvider` | `@medusajs/utils/dist/payment/abstract-payment-provider.js` | Base class implementing `getIdentifier()` from the static `identifier`; optional static `validateOptions`; constructor `(cradle, config)`; marker `_isPaymentProvider = true`. |
| Module default export | `@medusajs/modules-sdk/dist/loaders/module-provider-loader.js:37-40` | `export default { services: [MyProvider] }` — throws without it. |
| Loader registration | `@medusajs/payment/dist/loaders/providers.js:45` | Container key `pp_<identifier>[_<id>]`; eager `validateOptions`; DB upsert with disable-on-unregister. |
| Provider dispatch | `PaymentModuleService.getWebhookActionAndData` / `paymentProviderService_` | Official paths used by the webhook pipeline and reconciliation. |

**There is no upstream "capabilities" concept.** A grep for `capabilit`
across `@medusajs/types/dist/payment` returns zero matches. Capability
declaration (supported / unsupported / conditional) is therefore an
OpenShop-side responsibility — it must live in the conformance harness
(Phase 5), not be inferred from upstream types.

---

## 5. OpenShop-owned surfaces (inventory)

Shared files an extension may interact with, classified. Classification
definitions:

- **STABLE extension seam** — documented, additive-only, intended for
  third-party use; existing providers and core checkout must not need
  edits when a new provider uses it.
- **EXPERIMENTAL** — works today but not yet guaranteed additive; a
  Phase 4 exercise may justify a one-time fix, recorded with reasons.
- **INTERNAL** — provider-neutral machinery; a provider must never
  require edits here (an edit here means the boundary failed).
- **PROVIDER-OWNED** — belongs to one provider; never edited for another
  provider's sake.
- **UPSTREAM** — Medusa-owned (section 4).

| File | Role for an extension | Classification |
| --- | --- | --- |
| `apps/backend/medusa-config.ts` (`paymentProviders`, L55-93) | Registration: one array entry `{ resolve, id, options }` | **STABLE seam** (additive entry) |
| `apps/backend/src/lib/payment-webhooks.ts` `WEBHOOK_PROVIDERS` (L81-84) | Webhook path allowlist: one additive line mapping path segment → provider id | **STABLE seam** (additive line; explicit allowlist is deliberate) |
| `apps/backend/src/config/validate-env.ts` (L98-173) | Credential/env rules per provider (additive rule block) | **EXPERIMENTAL** (additive, but each new block is a core-file edit — record it) |
| `apps/storefront/src/lib/constants.tsx` `paymentInfoMap` (L8-48) | Display title/icon per provider id (additive entry) | **STABLE seam** (additive entry; already commented "Add in any payment providers you want to use") |
| `apps/storefront/src/lib/constants.tsx` predicates (L51-81) | Family classification (`isStripeLike`, `isTestPayment`, ...) | **EXPERIMENTAL** — new providers must NOT need a new predicate; the default branch must work (see gap G-1) |
| `apps/storefront/.../payment-button/index.tsx` (L30-45) | Where the pay button is chosen | **EXPERIMENTAL — GAP G-1**: default branch renders a disabled button for unknown ids, blocking checkout for any third-party provider |
| `apps/storefront/.../payment-details/index.tsx` (L31, L40) | Order confirmation payment summary | **EXPERIMENTAL — GAP G-2**: unguarded `paymentInfoMap[payment.provider_id].title/.icon` throws for unknown ids (the sibling lookups in `payment/index.tsx:215,228` and `payment-container/index.tsx:50,57` already use safe fallbacks) |
| `apps/storefront/.../payment/index.tsx` (L145-163, L215-216, L228) | Method list + summary | **INTERNAL** (already generic: unknown ids render via `PaymentContainer` with `provider_id` fallback) |
| `apps/storefront/.../payment-wrapper/index.tsx` | Stripe.js mount | **INTERNAL** (unknown providers pass through untouched) |
| `apps/storefront/src/app/api/payment-return/route.ts` | Stripe redirect return (`payment_intent*` params) | **PROVIDER-OWNED** (only relevant to redirect providers; a non-redirect provider never needs it) |
| `apps/backend/src/api/webhooks/[provider]/route.ts` | Thin webhook adapter | **INTERNAL** (provider-neutral, no change ever) |
| `apps/backend/src/api/middlewares.ts` (L54-65) | `preserveRawBody` for `/webhooks/*` | **INTERNAL** (provider-neutral, no change ever) |
| `apps/backend/src/lib/payment-webhooks.ts` pipeline (stages, `NON_APPLIED_ACTIONS`, `mapProviderVerificationError`) | Five-stage provider-neutral pipeline + documented error contract | **INTERNAL** (a provider obeys the documented error classes; never edits the pipeline) |
| `apps/backend/src/lib/payment-reconcile.ts` | Read-only status comparison via official dispatch | **INTERNAL** (provider-neutral by construction) |
| `apps/backend/src/modules/payment-events/*` | Webhook dedup journal + reconciliation journal | **INTERNAL** (provider-neutral) |
| `apps/backend/src/modules/payment-contract/contract.ts` | Reusable conformance harness (`runPaymentProviderContract`) | **STABLE seam for tests** (input is provider-supplied; harness itself is provider-neutral) |
| `apps/backend/src/modules/sim-payment/*` | Existing provider (G2) | **PROVIDER-OWNED** |
| `apps/backend/src/modules/dev-payment/*` | Existing provider (G5) | **PROVIDER-OWNED** |
| `@medusajs/payment-stripe` | Official Stripe adapter | **UPSTREAM** |
| `apps/backend/src/migration-scripts/initial-data-seed.ts` (L140) | Region provider seeding (`pp_system_default`) | **INTERNAL** (data operation to enable a provider in a region; not a code edit per provider) |
| Upstream contracts (section 4) | Interface, base class, loader, dispatch | **UPSTREAM** (versioned at 2.21.2) |

---

## 6. Boundary gaps found (to be exercised in Phase 4)

Two storefront gaps block a third-party provider from completing checkout
even when backend registration is perfect. Both are pre-existing
generalization gaps (not introduced by G16) and both are fixable without
touching any existing provider or the payment lifecycle:

- **G-1 (checkout button):** `payment-button/index.tsx:43-44` — the
  `default:` branch renders `<Button disabled>Select a payment
  method</Button>` for any provider id that is neither Stripe-like nor
  test-only. An unknown provider can never place an order. The fix must
  make the default branch behave like the manual/test path (place order
  directly) for non-redirect providers — without changing the behavior of
  the Stripe branch or the test branch.
- **G-2 (order confirmation crash):** `payment-details/index.tsx:31,40`
  — `paymentInfoMap[payment.provider_id].title` / `.icon` with no
  optional chaining. An order paid with an unregistered-in-map provider
  id crashes the order page. The fix is the same safe-fallback pattern
  the rest of the storefront already uses
  (`payment/index.tsx:215-216,228`; `payment-container/index.tsx:50,57`).

If either fix requires touching shared source during Phase 4, the
justification is recorded in the completion report together with the exact
files modified — and the audit re-asks whether the boundary was
sufficient (it is: both gaps are display/button dispatch, not payment
lifecycle).

Everything else in the trace is already provider-neutral: session
creation, authorize/capture/refund via the module dispatch, the webhook
pipeline, the journal, reconciliation, and the region-driven provider
list.

---

## 7. Registration design decision (input to Phase 2)

Two candidate seams for where a third-party provider's code lives:

1. **Direct entry in `paymentProviders`** (status quo pattern): the
   developer adds `{ resolve: "./src/extensions/<name>", id: "..." }` to
   `medusa-config.ts`. One line in one shared file; matches how
   dev-payment, sim-payment, and Stripe are registered today; loader
   resolves any path under the backend app (`resolveFromProject`).
2. **Extensions directory + registry import**: provider modules live in
   `apps/backend/src/extensions/<name>/` and `medusa-config.ts` imports a
   single static registry (e.g. `src/extensions/registry.ts`) that lists
   them, so per-provider edits concentrate in one provider-owned file.

Option 1 minimizes shared-file surface to exactly one array entry (the
same additive line class as `WEBHOOK_PROVIDERS` and `paymentInfoMap`) and
requires no new mechanism; option 2 reduces even that to a single import
line but adds a registry indirection that the loader does not need. Both
keep `WEBHOOK_PROVIDERS` as the explicit webhook allowlist (one additive
line for webhook-capable providers). The Phase 2 contract will pick and
document one; the Phase 4 exercise then measures the real edit set.

Test/build placement already supports either option: `tsconfig.json`
`include: ["**/*"]` compiles any directory under the backend app, and
`jest.config.js` globs (`**/src/**/__tests__/**/*.unit.spec.[jt]s`,
`**/integration-tests/http/*.spec.[jt]s`, `**/src/modules/*/__tests__/**`)
let a provider ship unit tests in its own folder without config changes.

---

## 8. Conformance baseline (input to Phase 5)

`src/modules/payment-contract/contract.ts` already exports a reusable
`runPaymentProviderContract` (11 ordered base checks + optional
`decline-stays-failed` + optional `webhook-rejects-unverifiable-payload`)
with provider-supplied inputs (`name`, `provider`, `amountMain`,
`expectedAmountMinor`, `initiateData`, `declineData`,
`expectedAuthorizeStatus`, `signedWebhooks`, `getAmountMinor`). It
encodes the 16-point contract from `docs/G2_PAYMENT_ARCHITECTURE_AUDIT.md`
§6 where locally testable.

Current gap for G16: **absent optionals are silently skipped** (e.g. no
`declineData` ⇒ decline checks do not run; `signedWebhooks: false` ⇒
webhook rejection does not run). G16 requires unsupported capabilities to
be *explicitly declared and asserted as unsupported*, not silently
skipped — Phase 5 extends the harness input with explicit capability
declarations and fails when a capability is neither supported-with-checks
nor declared-unsupported.

The harness runs credential-free against any provider class (the
simulator's full run and the deliberately-broken-provider negative runs
are in `src/modules/payment-contract/__tests__/`). Stripe's end-to-end
run remains blocked on credentials (G2-G) and is out of G16's claim.

---

## 9. What this audit does NOT claim

- No third-party provider exists yet; this audit only maps the terrain.
  The proof (copy → configure → register → conformance → checkout →
  webhook → remove) is Phases 3-4.
- **G2-G (real Stripe sandbox) was BLOCKED / NOT TESTED when this audit was
  written; it has since been executed (2026-12-05, 6/6 PASS, test mode) and
  Gate 3 moved FAIL → PASS (local, test-mode) — `docs/G2_SANDBOX_VALIDATION.md`.
  OpenShop remains NOT LAUNCH-READY on other gates.** Nothing in G16
  changes that, and nothing here claims real payment processing works.
- Passing CI or adding a reference provider does not imply every future
  third-party provider will work automatically — the boundary holds for
  the flows exercised in Phase 4, and gaps found there are recorded in
  the completion report.
- No live charges, no real credentials, and no changes to existing G2
  evidence were made during this audit.
