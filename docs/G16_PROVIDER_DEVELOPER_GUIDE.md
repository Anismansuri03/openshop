# G16 — Payment Provider Developer Guide

Status: G16 (Third-Extensibility Proof), 2026-11-14. This guide is the
step-by-step external-developer workflow for adding a payment provider to
OpenShop, as it was **actually executed** during the G16 exercise — every
step below was run against the real repository, and the evidence
(commands, exit codes, durations, test counts) is recorded inline and in
the final report. Companion documents:

- `docs/EXTENSIBILITY.md` — the extension contract (STABLE /
  EXPERIMENTAL / INTERNAL classification) this workflow implements.
- `docs/G16_EXTENSIBILITY_AUDIT.md` — the read-only audit the contract
  is built on.
- `docs/G16_CONFORMANCE_TESTING.md` — the conformance harness and
  capability declaration model.

Truthfulness boundaries, stated up front:

- The exercise proves the seam for **one reference provider**
  (`acme-pay`, a mechanical copy of the template). It is **not** a claim
  that every third-party provider will work automatically.
- The reference provider is credential-free and can never move money.
- **G2-G (real Stripe sandbox validation) was BLOCKED / NOT TESTED when
  this document was written; it has since been executed (2026-12-05,
  6/6 PASS, test mode) and Gate 3 moved FAIL → PASS (local, test-mode) —
  see `docs/G2_SANDBOX_VALIDATION.md`. OpenShop remains NOT
  LAUNCH-READY (gates 8/12 UNVERIFIED, 10/11 PARTIAL).** G9 passing does
  not by itself change Gate 3. Nothing in this
  document changes that.

## 0. What you start with

The credential-free reference template ships at:

```text
apps/backend/examples/extensions/example-pay/
├── index.ts                          # module entry: export default { services: [...] }
├── services/example-pay.ts           # the provider class (implements IPaymentProvider)
├── webhook-signature.ts              # its own signature scheme (header + HMAC)
├── webhook-fixtures.ts               # deterministic webhook event fixtures
├── README.md                         # short workflow
└── __tests__/example-pay.unit.spec.ts  # 15 tests incl. the full contract run
```

At rest the template is **not registered**: no config entry, no webhook
allowlist line, no storefront map entry. It never appears in any
checkout. Its own unit suite runs in CI (the unit `testMatch` includes an
`examples/` glob) so the template stays continuously verified.

Prerequisites: PostgreSQL reachable (integration suites), the repo's
`.env`, `pnpm` (detected from the root `packageManager` field). No
payment credentials of any kind are required or used.

## 1. Copy and rename

Copy the template to a provider directory the backend can resolve —
`apps/backend/src/extensions/<name>/` is the convention:

```powershell
Copy-Item -Recurse apps/backend/examples/extensions/example-pay apps/backend/src/extensions/acme-pay
```

Then rename mechanically. The G16 exercise used a scripted rename
(`g16-copy.ps1`) with these rules:

| Pattern | Becomes | Example |
| --- | --- | --- |
| `example-pay` | `acme-pay` | directory, file names, identifier, signature header `x-acme-pay-signature` |
| `ExamplePay*` | `AcmePay*` | class `AcmePayProvider`, type `AcmeWebhookSession` |
| `EXAMPLE_*` / `EXAMPLE_PAY` | `ACME_*` / `ACME_PAY` | env vars (`ACME_PAY_WEBHOOK_SECRET`, `ENABLE_ACME_PAY_PROVIDER`) |
| `exm_` | `acm_` | fixture id prefixes |
| lowercase `example` (prose) | `acme` | comments, README |

**Deliberately NOT renamed — provider-private keys:** the session state
key `example_pay` and the event prefix `example.payment.*` are parsed
only by this provider's own code, only on its own webhook path. Renaming
them is optional; leaving them is safe because nothing outside the
provider reads them. They must never collide with *another* provider's
key if you register two copies — rename them if you do.

**One mechanical fix after copying:** the copied unit spec sits one
directory level shallower than the template (`src/extensions/<name>/`
vs `examples/extensions/<name>/`), so its relative import of the
contract harness changes from
`../../../../src/modules/payment-contract/contract` to
`../../../modules/payment-contract/contract`.

Verification (the exercise ran 12 checks — identifier, class name, state
key preserved, event prefix preserved, signature header, fallback
secret, env var names, index entry, spec import depth, spec provider id,
no `ExamplePay`/`exm_` leftovers):

```text
12/12 checks OK
```

## 2. Register (exactly three edits + one data operation)

Full details and the why are in `docs/EXTENSIBILITY.md` §4. The complete
set:

```ts
// 1. apps/backend/medusa-config.ts — one entry in paymentProviders
{
  resolve: "./src/extensions/acme-pay",
  id: "default",
  options: {
    webhookSecret:
      process.env.ACME_PAY_WEBHOOK_SECRET ||
      ((process.env.NODE_ENV || "development") === "production" ? "" : "acme-pay-local-webhook-secret"),
  },
}
```

```ts
// 2. apps/backend/src/lib/payment-webhooks.ts — one allowlist line
const WEBHOOK_PROVIDERS = {
  "sim-payment": "pp_sim-payment_default",
  stripe: "pp_stripe_stripe",
  "acme-pay": "pp_acme-pay_default", // additive
}
```

```tsx
// 3. apps/storefront/src/lib/constants.tsx — one paymentInfoMap entry
"pp_acme-pay_default": {
  title: "Acme Pay (test only)", // test-only providers must say so
  icon: <CreditCard />,
},
```

```text
// 4. region data — offer it (data operation, no code)
region.payment_providers += "pp_acme-pay_default"
```

No other file changes for registration. Core checkout, order, and
payment-lifecycle code is untouched; the existing providers
(dev-payment, sim-payment, Stripe) are untouched. The provider's
container key is derived upstream: `` `pp_${identifier}_${id}` `` with
`static identifier = "acme-pay"` and registration `id: "default"` →
`pp_acme-pay_default`.

After registration: `npx tsc --noEmit` exit 0; focused unit run
4 suites / 46 tests passed (acme-pay + example-pay + payment-contract +
stripe-provider), exit 0, 18.439 s.

## 3. Conformance (offline, credential-free)

Run the provider's unit suite — it executes the full provider-neutral
contract plus webhook-scheme, boot-validation, and webhook-lifecycle
checks (see `docs/G16_CONFORMANCE_TESTING.md`):

```powershell
cd apps/backend
pnpm run test:unit -- src/extensions/acme-pay/__tests__/acme-pay.unit.spec.ts
```

G16 evidence: acme-pay 15/15 and example-pay 15/15, exit 0.

## 4. HTTP acceptance (real backend, disposable database)

The acceptance suite pattern used by G16 (the temporary
`integration-tests/http/g16-extensibility.spec.ts`, 8 tests) runs
against a real booted backend and a dedicated suite database
(`openshop_g16_extensibility`, created + migrated by a prep script, then
dropped by the test runner — the developer's configured database is
never touched). The eight scenarios:

1. **Registration** — the provider boots registered and enabled and is
   offered in the store's region alongside the existing providers
   (sim, dev, manual all still enabled).
2. **Direct checkout** — a cart completes into an order with a session
   for the new provider (generic place-order path, synchronous
   authorize).
3. **Provider-private state** — the session carries the provider's own
   state blob with an exact integer minor-unit amount.
4. **Signature rejection** — a wrong secret answers 400, writes NO
   journal row, leaves the session untouched.
5. **Amount mismatch** — a correctly signed event with a different
   amount is rejected 400 before any state is written.
6. **Webhook lifecycle** — a signed success event runs the official
   `processPaymentWorkflow`: pending cart completes into an order, the
   payment is captured, the journal records the event as processed.
7. **Deduplication** — an identical redelivery answers
   `{received:true, duplicate:true}` and creates no second order.
8. **Unknown provider path** — answers 404.

### 4.1 Evidence run 1 — FAILED (recorded honestly)

```text
prep:  g16-prep.ps1                      exit 0 (create + migrate + seed)
run:   g16-http-run.ps1 -Pattern g16-extensibility
       1 suite, 8 tests: 6 passed / 2 failed, exit 1, 58,025 ms
```

Tests 6 and 7 failed with an HTTP 500 from the capture step:

```text
"You cannot capture more than the authorized amount substracted by
what is already captured."
```

**Root cause (a real defect in the provider, found by the exercise):**
the webhook result returned `data.amount` in **minor units** (1050)
while the session was authorized for **10.50 main units** —
`processPaymentWorkflow` captures exactly `data.amount`, so the capture
exceeded the authorization. The simulator's own handler returns
`session.amount` (main units); the template had diverged.

### 4.2 The fix (provider code only — no core changes)

In **both** the template and the copy:

- `getWebhookActionAndData` now returns
  `data: { session_id, amount: session.amount }` (main units, straight
  from the session — same contract as the simulator), with a comment
  explaining why;
- the webhook session retrieve adds `"amount"` to its `select` and the
  session type gains an `amount: BigNumberValue` field documenting the
  requirement;
- both unit specs now assert `data.amount === 10.5` (main units) so
  this bug class cannot return.

No shared/core file was modified for this fix. After the fix:
`tsc --noEmit` exit 0; unit acme-pay + example-pay 30/30, exit 0,
9.021 s.

### 4.3 Evidence run 2 — PASSED

```text
prep:  g16-prep.ps1                      exit 0
run:   g16-http-run.ps1 -Pattern g16-extensibility
       1 suite / 8 tests passed, exit 0, 59,055 ms
```

## 5. Coexistence (existing suites with the new provider registered)

The G2 payment suite was run **with acme-pay still registered**:

```text
prep:  g2-prep.ps1                       exit 0
run:   g16-http-run.ps1 -Pattern g2-payment
       1 suite / 13 tests passed, exit 0, 71,281 ms
```

The existing providers' behavior is unchanged by the third registration.

## 6. Storefront: two boundary fixes (shared source, justified)

Exercising a *new* provider through checkout exposed two gaps in shared
storefront display code (audit §6, gaps G-1 and G-2). Per the G16 rule,
a shared-source change during Phase 4 must be justified as a boundary
insufficiency — these were: the seam worked for registration but the
storefront could not *render* an unknown provider.

**G-1 — payment button dead-end.**
`apps/storefront/src/modules/checkout/components/payment-button/index.tsx`
default branch rendered a disabled "Select a payment method" for any
provider without a specialized branch, so a selected third-party
provider could never place an order. Fix: the disabled prompt appears
only when **no provider is selected**; once a provider is selected, the
generic place-order path runs (the same path the test providers use) —
correct for providers whose confirmation is server-side/webhook driven.
Providers needing client-side confirmation (Stripe elements, redirects)
still add their own branch above; the Stripe path is unchanged.

**G-2 — order page crash.**
`apps/storefront/src/modules/order/components/payment-details/index.tsx`
indexed `paymentInfoMap[payment.provider_id]` unguarded, crashing the
order page for any provider id not in the display map (e.g. a provider
registered before its map entry ships). Fix: all lookups guarded;
unknown ids degrade to the raw provider id and the icon is omitted —
the same fallback pattern `payment-container` already used.

Both fixes are additive guard behavior, verified by new tests:
`payment-button.test.ts` (5 tests) and `payment-details.test.ts` (3
tests); storefront suite 9 files / 95 tests, exit 0. The full G16
battery below re-verifies everything afterwards.

After the exercise the `paymentInfoMap` acme entry was reverted
(the map returned byte-exact to baseline); the G-1/G-2 guard fixes
remain, as they are boundary improvements for *any* provider.

## 7. Disable

Disable = remove the registration entries (config entry + webhook
allowlist line; optionally the map entry), keep the directory. Evidence
(temporary `g16-disable.spec.ts`, 4 tests, config entries reverted):

```text
prep:  g16-prep.ps1                      exit 0
run:   g16-http-run.ps1 -Pattern g16-disable
       1 suite / 4 tests passed, exit 0, 38,171 ms
```

Verified: the payment module has no `pp_acme-pay_*` provider; the region
offers only the baseline providers (manual + simulator);
`POST /webhooks/acme-pay` answers **404** while the simulator's route
stays live (wrong signature → 400, not 404); sim/dev/system remain
registered and enabled. (Upstream loader behavior: on the next boot the
provider row is disabled in the database — audit §2.2.)

## 8. Removal

Removal = additionally deleting the provider directory and any temporary
test files. Evidence:

```text
deleted: apps/backend/src/extensions/acme-pay/           (6 files;
          snapshot kept outside the repo for provenance)
deleted: integration-tests/http/g16-extensibility.spec.ts
deleted: integration-tests/http/g16-disable.spec.ts
reverted: storefront paymentInfoMap acme entry
git diff: EMPTY for medusa-config.ts, payment-webhooks.ts,
          constants.tsx  (byte-exact baseline restoration)
npx tsc --noEmit                                       exit 0
```

## 9. Files modified by the whole exercise (exact list)

Shared/source files changed **permanently** (with justification):

| File | Change | Why shared |
| --- | --- | --- |
| `apps/backend/jest.config.js` | additive `examples/` glob in the unit `testMatch` | template suites must run in the unit task; `src` glob unchanged |
| `apps/backend/src/modules/payment-contract/contract.ts` | capability declaration model (Phase 5 harness) | harness is provider-neutral by design |
| `apps/backend/src/modules/payment-contract/__tests__/payment-contract.unit.spec.ts` | declaration-model tests | alongside the harness |
| `apps/storefront/.../payment-button/index.tsx` | G-1 default-branch fix | boundary gap (§6) |
| `apps/storefront/.../payment-details/index.tsx` | G-2 guarded lookups | boundary gap (§6) |

New files: `apps/backend/examples/extensions/example-pay/` (5 files),
`payment-button.test.ts`, `payment-details.test.ts`, and the four G16
docs (`EXTENSIBILITY.md`, `G16_EXTENSIBILITY_AUDIT.md`,
`G16_PROVIDER_DEVELOPER_GUIDE.md`, `G16_CONFORMANCE_TESTING.md`).

Temporary files (created and deleted during the exercise, evidence kept
in the report): `src/extensions/acme-pay/` (6 files),
`integration-tests/http/g16-extensibility.spec.ts`,
`integration-tests/http/g16-disable.spec.ts`.

**Not modified at any point:** checkout workflows, order flows, the
webhook pipeline stages, the dedup/reconciliation journal, and all three
existing providers.

## 10. Full regression (after removal)

```text
backend unit                13 suites / 192 tests   exit 0  (35.845 s)
backend integration:modules  6 suites /  99 tests   exit 0  (21.96 s)
backend integration:http     6 suites /  47 tests   exit 0  (323,656 ms)
backend integration:migrate  2 suites /   8 tests   exit 0  (206.186 s)
storefront tests             9 files  /  95 tests   exit 0  (1.98 s)
backend lint                 0 errors / 30 warnings exit 0  (warnings pre-existing)
storefront lint              exit 0                 (2 pre-existing react-hooks warnings)
tsc backend + storefront     exit 0
pnpm run build (with documented
  NEXT_PUBLIC_BASE_URL override)   2/2 tasks exit 0  (53.394 s)
```

Failed attempts recorded honestly (all environmental or test-assertion
issues, fixed and re-run green; none were silent retries):

- acceptance run 1: 6/8, exit 1 (the `data.amount` defect, §4.1);
- storefront test run 1: 1 failed, exit 1 (test regex matched Tailwind
  `disabled:` class names — assertion fixed to check the attribute);
- storefront `tsc` run 1: exit 1 (TS2698 in the new test file — fixed);
- `pnpm run build` run 1: exit 1 — stock `.env` loopback is refused by
  design for production builds (`docs/local-development.md` §"Production
  builds require a public storefront origin"); re-run with the
  documented override, exit 0;
- migrate run 1: exit 1 — `DB_*` unset in that shell; re-run with
  `DB_*` parsed from `.env`, exit 0.

## 11. What this workflow does NOT prove

- Not every third-party provider will work automatically: redirect/3DS
  providers need their own payment-button branch and return route
  (`docs/EXTENSIBILITY.md` §7–8); credential-bearing providers need
  their own `validate-env` rules (EXPERIMENTAL surface).
- The harness cannot *prove* a provider "cannot decline" — that
  limitation is documented in `docs/G16_CONFORMANCE_TESTING.md`.
- No real payment processing **is proven by this document**: **G2-G was
  BLOCKED / NOT TESTED when this document was written and has since
  been executed (2026-12-05, 6/6 PASS, test mode) — Gate 3 moved FAIL →
  PASS (local, test-mode), `docs/G2_SANDBOX_VALIDATION.md`; OpenShop
  remains NOT LAUNCH-READY on other gates** until real Stripe sandbox
  validation runs
  with credentials.
