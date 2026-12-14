# Payment Provider Extensibility

Status: G16 (Third-Party Extensibility Proof), 2026-11-14.
Companion documents:

- `docs/G16_EXTENSIBILITY_AUDIT.md` — the read-only audit this contract is
  built on (registration trace, payment-completion trace, shared-file
  inventory).
- `docs/G16_PROVIDER_DEVELOPER_GUIDE.md` — the step-by-step external
  developer workflow, exercised end to end during G16.
- `docs/G16_CONFORMANCE_TESTING.md` — the conformance harness and the
  capability declaration model.

## 1. What this document is

The extension contract for adding a payment provider to OpenShop without
modifying core checkout, order, or payment-lifecycle code, and without
touching existing providers (dev-payment, sim-payment, the official Stripe
adapter). It states which surfaces a third-party developer may rely on
(**STABLE**), which work today but are not yet guaranteed additive
(**EXPERIMENTAL**), which are provider-neutral internals that must never be
edited to add a provider (**INTERNAL**), and which belong to Medusa itself
(**UPSTREAM**, version-pinned).

Truthfulness boundaries, stated up front:

- This contract proves the extension seam for the flows the G16 exercise
  actually runs (registration, conformance, checkout payment, webhook
  lifecycle, disable, removal). It is **not** a claim that every
  third-party provider will work automatically. Providers with behaviors
  the exercise does not cover (off-site redirects, 3DS, wallet buttons)
  have explicit gaps noted in section 7 and 8.
- **G2-G (real Stripe sandbox validation) was BLOCKED / NOT TESTED when
  this document was written; it has since been executed (2026-12-05,
  6/6 PASS, test mode) and Gate 3 moved FAIL → PASS (local, test-mode) —
  see `docs/G2_SANDBOX_VALIDATION.md`. OpenShop remains NOT
  LAUNCH-READY (gates 8/12 UNVERIFIED, 10/11 PARTIAL).** Nothing in this
  document changes that.
- The reference provider (section 4) is credential-free and can never
  move money. It proves the seam, not payment readiness.

## 2. The extension boundary

A provider plugs into OpenShop at exactly three seams, all additive:

1. **Registration** — one entry in the `paymentProviders` array in
   `apps/backend/medusa-config.ts`. This is how the payment module's
   provider loader discovers the provider class (see audit section 2).
2. **Webhook path** (only if the provider receives webhooks) — one line
   in the `WEBHOOK_PROVIDERS` allowlist in
   `apps/backend/src/lib/payment-webhooks.ts`. The five-stage pipeline
   behind that allowlist is provider-neutral and never edited per
   provider.
3. **Storefront display** — one entry in `paymentInfoMap` in
   `apps/storefront/src/lib/constants.tsx` (title and icon), plus a data
   operation to offer the provider in a region.

Everything else a provider needs — the interface it implements, the
container key it gets, signature verification, the dedup journal,
reconciliation — is either provided by Medusa upstream or already
provider-neutral in OpenShop.

The rule this contract enforces: **adding a provider never modifies a
file in section 3.4 (INTERNAL), never modifies an existing provider, and
never branches on the new provider's id in core lifecycle code.** If an
exercise step appears to require that, the boundary is insufficient and
the gap is recorded (the two known storefront display gaps are handled in
section 7).

## 3. Interface classification

### 3.1 UPSTREAM — Medusa-owned, pinned at 2.21.2

These are versioned dependencies, not OpenShop seams. OpenShop does not
own them and cannot change them; they are re-audited on any Medusa
upgrade (section 9).

| Contract | Location | Notes |
| --- | --- | --- |
| `IPaymentProvider` | `@medusajs/types/dist/payment/provider.d.ts:384` | Required methods: `getIdentifier`, `initiatePayment`, `updatePayment`, `deletePayment`, `authorizePayment`, `capturePayment`, `refundPayment`, `retrievePayment`, `cancelPayment`, `getPaymentStatus`, `getWebhookActionAndData`. Account-holder / payment-method methods are optional (since 2.5). |
| `AbstractPaymentProvider` | `@medusajs/utils/dist/payment/abstract-payment-provider.js` | Base class: `getIdentifier()` from static `identifier`, optional static `validateOptions`, constructor `(cradle, config)`. |
| Provider loader | `@medusajs/payment/dist/loaders/providers.js:45` | Container key `` `pp_${identifier}_${id}` ``; eager `validateOptions` at boot; DB upsert with disable-on-unregister. |
| Module export shape | `@medusajs/modules-sdk/dist/loaders/module-provider-loader.js:37-40` | Default export must expose `services: [...]` or boot fails. |
| Dispatch paths | `PaymentModuleService.getWebhookActionAndData`, `paymentProviderService_.getStatus` | The official dispatch used by the webhook pipeline and reconciliation. |

Version compatibility: all of the above are pinned to exactly 2.21.2 in
the lockfile. A Medusa upgrade may change method sets, option shapes, or
loader behavior; the conformance harness (section 6) and the audit are
the regression net that detects it.

### 3.2 STABLE — OpenShop extension seams (additive only)

Documented, intended for third-party use, and proven additive by the G16
exercise: existing providers and core checkout required no edits to
accept the reference provider beyond the entries below.

| Seam | File | What "adding" means |
| --- | --- | --- |
| Provider registration | `apps/backend/medusa-config.ts` (`paymentProviders`, L55-93) | One array entry: `{ resolve: "<path-or-package>", id: "<id>", options?: {...} }`. |
| Module shape | provider directory `index.ts` | `export default { services: [ProviderClass] }` (pattern: `src/modules/sim-payment/index.ts`). |
| Provider class | provider `services/*.ts` | Extends `AbstractPaymentProvider`, static `identifier`, implements `IPaymentProvider`. |
| Boot validation | provider static `validateOptions` | Runs eagerly at boot; the place to refuse bad options or production (pattern: sim-payment L373-399). |
| Webhook path allowlist | `apps/backend/src/lib/payment-webhooks.ts` (`WEBHOOK_PROVIDERS`, L81-84) | One line mapping the public path segment to the container key, e.g. `"my-provider": "pp_my-provider_default"`. |
| Webhook error contract | `payment-webhooks.ts` `mapProviderVerificationError` (L108-145) | Provider throws `MedusaError` types per the table in section 5.3; the mapping is fixed and tested. |
| Raw body | `apps/backend/src/api/middlewares.ts` (L54-65) | Already enabled for `/webhooks/*` — no per-provider action. |
| Storefront display | `apps/storefront/src/lib/constants.tsx` (`paymentInfoMap`, L8-48) | One entry: `{ title, icon }` for the `pp_*` id. |
| Region offering | region data (`payment_providers` array) | Data operation via admin/store API; no code. Seed default is `["pp_system_default"]` (`initial-data-seed.ts:140`). |
| Conformance harness | `apps/backend/src/modules/payment-contract/contract.ts` | `runPaymentProviderContract` with explicit capability declarations (section 6). |

### 3.3 EXPERIMENTAL — works today, not guaranteed additive

Used successfully, but either touches a shared startup file, depends on
Medusa internals, or covers a display concern that may be redesigned.
Third-party providers may use these; the exact shape may change with
justification and a changelog entry.

| Surface | File | Why experimental |
| --- | --- | --- |
| Per-provider env rules | `apps/backend/src/config/validate-env.ts` (L98-173) | Additive rule blocks for credential-bearing providers, but they live in shared startup validation; credential-free providers need none. |
| Storefront family predicates | `constants.tsx` `isStripeLike` / `isTestPayment` (L51-81) | Badge and button-family display only. After the boundary fix (section 7) no provider *requires* a new predicate; test-only providers should be labelled via their `paymentInfoMap` title instead. |
| Payment button families | `payment-button/index.tsx` (L30-45) | The default branch is the generic inline place-order path (section 7). A redirect/3DS provider must add its own branch — explicitly unsupported by the default (section 8). |
| Redirect return handling | `apps/storefront/src/app/api/payment-return/route.ts` | Stripe-parameter-specific (`payment_intent*`). A redirect provider needs its own return route — not provided generically. |
| Reconciliation provider view | `apps/backend/src/lib/payment-reconcile.ts` (L25-33) | Reached structurally through the payment module's own dispatch (`paymentProviderService_.getStatus`); version-dependent on Medusa internals, no parallel abstraction. |

### 3.4 INTERNAL — provider-neutral, never edited to add a provider

| Surface | File | Why internal |
| --- | --- | --- |
| Webhook pipeline stages, `NON_APPLIED_ACTIONS` | `apps/backend/src/lib/payment-webhooks.ts` | Five-stage provider-neutral pipeline (verify → extract → reserve → apply → finalize). A provider plugs in at the allowlist and by obeying the error contract; the stages never branch on provider id. |
| Dedup / reconciliation journal | `apps/backend/src/modules/payment-events/*` | Insert-first reservation, duplicate/in-flight semantics, run journaling — all keyed by provider id as data, never as code. |
| Reconciliation classification | `payment-reconcile.ts` (`classifyReconcile`) | Pure local-vs-provider comparison; the only provider method called is `getPaymentStatus`. |
| Cart/order/workflow lifecycle | `src/workflows`, `src/subscribers`, store routes | Provider-neutral by construction (verified by grep in the audit; no `pp_` branching). |
| HTTP middleware | `src/api/middlewares.ts` | Raw-body preservation and rate limits apply to all providers alike. |
| Existing providers | `src/modules/dev-payment`, `src/modules/sim-payment`, `@medusajs/payment-stripe` | Owned by their own milestones; never modified to accommodate another provider. |

## 4. The registration seam (decision)

**Decision:** third-party provider code lives in a self-contained
directory. The reference template ships at
`apps/backend/examples/extensions/<name>/`; a deployment's own providers
typically live at `apps/backend/src/extensions/<name>/` (any path the
backend can resolve works — the loader resolves relative to the backend
app directory, audit section 2.2). Both locations are inside the
backend's TypeScript project (`tsconfig.json` `include: ["**/*"]`), so
both compile and test identically.

Why an `examples/extensions` directory rather than registering the
template directly: the template is a *copy source*, not a deployed
provider. It is not registered at rest; the G16 exercise copies it to a
new name, registers the copy, runs the full workflow, then removes it
(restore-to-baseline is part of the proof). The template's own test
suite keeps it continuously verified in CI without it ever appearing in
anyone's checkout.

Registration in full — the complete set of edits for a webhook-capable
provider `my-provider` registered under id `default`:

```ts
// 1. apps/backend/medusa-config.ts — one entry in paymentProviders
{
  resolve: "./src/extensions/my-provider",
  id: "default",
  options: { webhookSecret: process.env.MY_PROVIDER_WEBHOOK_SECRET || "<non-production fallback>" },
}
```

```ts
// 2. apps/backend/src/lib/payment-webhooks.ts — one allowlist line
const WEBHOOK_PROVIDERS = {
  "sim-payment": "pp_sim-payment_default",
  stripe: "pp_stripe_stripe",
  "my-provider": "pp_my-provider_default", // additive
}
```

```tsx
// 3. apps/storefront/src/lib/constants.tsx — one paymentInfoMap entry
"pp_my-provider_default": {
  title: "My Provider (test only)", // test-only providers must say so
  icon: <CreditCard />,
},
```

```text
// 4. region data — offer it (data operation, no code)
region.payment_providers += "pp_my-provider_default"
```

Disabling = removing entries 1-2 (and optionally 3-4); the loader
disables the provider row in the database on the next boot (upstream
behavior, audit section 2.2). Removal = additionally deleting the
provider directory. The G16 exercise performs disable and removal and
verifies that dev-payment, sim-payment, and Stripe registration are
byte-for-byte unchanged afterwards.

Credential-free providers (like the reference provider) need no
`validate-env.ts` block and no real secret: their `validateOptions`
supplies the same non-production fallback pattern sim-payment uses.

## 5. Provider implementation contract

On top of the upstream interface (section 3.1), OpenShop conventions a
provider follows. These are conventions, not enforced seams — the
conformance harness (section 6) checks the testable parts.

### 5.1 Module and class shape

```ts
// <provider>/index.ts
import MyProvider from "./services/my-provider"
export default { services: [MyProvider] }
```

```ts
// <provider>/services/my-provider.ts
export class MyProvider extends AbstractPaymentProvider<MyOptions> {
  static identifier = "my-provider" // becomes pp_my-provider_<id>
  static validateOptions(options?: Record<any, any>): void { /* fail fast */ }
  // ... IPaymentProvider methods
}
```

### 5.2 State, money, and idempotency

- Session state lives in the payment session's `data` blob under the
  provider's **own namespaced key** (e.g. `data.my_provider_state`) —
  never a key another provider uses.
- Money is integer minor units everywhere (`BigNumber`-compatible
  integers). No float arithmetic, ever. Amounts persisted at initiation
  must equal the amount asserted at capture (harness check
  `initiate-integer-minor-units`).
- `context.idempotency_key` drives idempotency: repeating
  initiate/authorize/capture/refund with the same key must not
  double-effect (harness checks `authorize-idempotent`,
  `capture-no-double-count`).
- A declined authorization returns `PaymentSessionStatus.ERROR` and
  stays `ERROR` on retry — failure never silently becomes success
  (harness check `decline-stays-failed` when decline is a declared
  capability).

### 5.3 Webhook and error contract

- Signature verification happens **inside** the provider's
  `getWebhookActionAndData`, over the exact raw bytes (`payload.rawData`),
  using the provider's own scheme (own header name and algorithm — the
  reference provider shares no code with sim-payment or Stripe).
- Unverifiable deliveries are rejected, never resolved into an action
  (harness check `webhook-rejects-unverifiable-payload`).
- Error classes map to HTTP through the fixed table in
  `mapProviderVerificationError`:

  | Provider throws | HTTP |
  | --- | --- |
  | `MedusaError UNAUTHORIZED` (bad signature) | 400 |
  | `MedusaError INVALID_DATA` (malformed event) | 400 |
  | `MedusaError UNEXPECTED_STATE` (amount/currency mismatch) | 400 |
  | `MedusaError NOT_FOUND` (unknown session/resource) | 404 |
  | plain error naming "Unable to retrieve the payment provider" | 404 |
  | anything else | 500 (never an acknowledgment) |

- Events the provider does not handle return
  `PaymentActions.NOT_SUPPORTED` (acknowledged, zero writes) — unknown
  event types must not retry forever.
- Amount/currency consistency is checked against the session's
  authoritative amount before any write; mismatches throw
  `UNEXPECTED_STATE`.
- State transitions are advance-only: stale or out-of-order events
  return `NOT_SUPPORTED` and write nothing.

### 5.4 Boot behavior

`validateOptions` runs eagerly at boot. It must: reject missing/empty
required options by variable name (never echoing values), and — for any
provider that cannot move real money — refuse `NODE_ENV=production`
unless an explicit acknowledgment variable is set (patterns:
`ENABLE_SIM_PAYMENT_PROVIDER`, `ENABLE_DEV_PAYMENT_PROVIDER`).

## 6. Capability declaration model (conformance)

The harness `runPaymentProviderContract`
(`src/modules/payment-contract/contract.ts`) executes ordered checks
against any provider instance, credential-free and offline. Every
**optional** capability is declared explicitly by the caller as one of:

- **supported** — with the data needed to exercise it; the harness runs
  the behavioral check;
- **unsupported** — with a reason; the harness runs an explicit
  *declaration check* (and, where meaningful, a safety probe proving the
  unsupported path cannot apply state, e.g. an absent or
  `NOT_SUPPORTED`-only webhook handler).

A capability can never be silently skipped: omitting a declaration is a
harness input error, and every run's returned `checks` list names every
capability it touched. Details, check names, and the full matrix live in
`docs/G16_CONFORMANCE_TESTING.md`.

## 7. Storefront display contract

After the G16 boundary fixes (applied once, recorded in the completion
report; the gaps are documented in audit section 6):

- **Unknown provider ids are first-class in checkout.** The payment
  method list already renders any region-offered provider
  (`payment-container` falls back to the raw id for the title). The
  payment button's default branch places the order through the generic
  inline path (`payment-button/index.tsx`) instead of rendering a
  disabled button (former gap G-1).
- **Order confirmation never crashes on unknown ids.** Payment method
  title and icon fall back to the raw provider id and a generic icon
  (former gap G-2), matching the fallback pattern the checkout step
  already used.
- **Test-only providers are visibly labelled** via their
  `paymentInfoMap` title convention (e.g. `"... (test only)"`). The
  `isTestPayment` badge predicate remains an optional EXPERIMENTAL
  additive line (section 3.3), not a requirement.
- **Stripe-like providers keep their existing path** (Stripe.js wrapper,
  Payment Element, `/api/payment-return`); the fixes do not alter it.

## 8. Broader integration assessment (Phase 6 — docs only)

Deliberately **not built**: a universal plugin framework. What OpenShop
ships is the same shape Medusa itself uses for its official providers —
a config-entry registration seam plus a documented interface — and the
G16 exercise proves it works for an independent provider.

What a full plugin framework would additionally provide, and why it is
out of scope now:

| Capability | Why not now |
| --- | --- |
| Admin UI for provider configuration (per-provider settings forms) | No third-party provider has shipped; speculative UI without consumers. |
| Per-provider env schema generation / `.env.template` automation | Providers register options explicitly in `medusa-config.ts` today; automation is convenience, not necessity. |
| Webhook endpoint auto-registration from provider metadata | The explicit allowlist is a deliberate security property (audit section 3.3); auto-registration would weaken it. |
| npm package distribution and consumption flow for provider packages | The exercise copies a directory; package publishing is a release-process concern (see `docs/RELEASING.md`) for a future milestone. |
| Provider capability discovery API (storefront asks the backend what a provider supports) | The upstream payment types have no capability concept (audit section 4); building one would be an OpenShop-specific parallel abstraction. |
| Per-region eligibility rules, settlement-currency visibility | Already listed as missing in `docs/G2_PAYMENT_ARCHITECTURE_AUDIT.md` §4.5 — a commerce feature, not an extension-seam feature. |

Trigger to revisit: two or more external providers in active use, or a
documented need for merchants to configure providers without touching
`medusa-config.ts`. Until then the config-entry seam is the contract.

## 9. Version compatibility

Everything in section 3.1 is pinned to Medusa 2.21.2. On upgrade:

1. Re-run the read-only audit (section-by-section diff of the interface,
   loader, and dispatch paths).
2. Run the conformance harness against all local providers — it is the
   executable form of the contract.
3. Re-verify the webhook error-class table against the payment module's
   behavior.

EXPERIMENTAL surfaces (section 3.3) are the most likely to shift; STABLE
seams (section 3.2) change only with a changelog entry and doc update.

## 10. What this contract does not claim

- Not every third-party provider will work automatically: redirect/3DS
  providers need their own button branch and return route (section 7, 8);
  credential-bearing providers need their own `validate-env` rules
  (EXPERIMENTAL, section 3.3).
- No real payment processing is proven **by this document**. **G2-G was
  BLOCKED / NOT TESTED when this document was written and has since
  been executed (2026-12-05, 6/6 PASS, test mode) — Gate 3 moved FAIL →
  PASS (local, test-mode), `docs/G2_SANDBOX_VALIDATION.md`; OpenShop is
  still NOT LAUNCH-READY** until real
  Stripe sandbox validation is completed with credentials.
- The reference provider never moves money and refuses production
  unless explicitly acknowledged; it is a seam proof, not a payment
  method.
