# G16 — Payment Provider Conformance Testing

Status: G16 (Third-Extensibility Proof), 2026-11-14. This document
describes the provider-neutral conformance harness, its capability
declaration model, the rules for unsupported capabilities, and the
harness's known limitations. Companion documents:

- `docs/EXTENSIBILITY.md` — the extension contract (§6 is the summary of
  this model).
- `docs/G16_PROVIDER_DEVELOPER_GUIDE.md` — the external-developer
  workflow that exercises conformance end to end.
- `docs/G16_EXTENSIBILITY_AUDIT.md` — the read-only audit (§8 is the
  conformance baseline this harness was built from).

Truthfulness boundary: the harness is a **credential-free, offline**
check of provider behavior. It does not prove real payment processing.
**G2-G was BLOCKED / NOT TESTED when this document was written; it has
since been executed (2026-12-05, 6/6 PASS, test mode) — Gate 3 moved
FAIL → PASS (local, test-mode), see `docs/G2_SANDBOX_VALIDATION.md`.
OpenShop remains NOT LAUNCH-READY (gates 8/12 UNVERIFIED, 10/11 PARTIAL).**

## 1. What the harness is

`runPaymentProviderContract` in
`apps/backend/src/modules/payment-contract/contract.ts` executes an
ordered list of behavioral checks against any provider instance. It is
the executable form of the 16-point contract in
`docs/G2_PAYMENT_ARCHITECTURE_AUDIT.md`, extended in G16 with explicit
capability declarations.

Design properties:

- **Provider-neutral** — the harness imports nothing from any provider;
  a caller passes a provider instance (the reference template runs it
  against itself in its own unit suite).
- **Credential-free and offline** — no network, no secrets, no database.
- **No money arithmetic** — the caller supplies `amountMain`,
  `expectedAmountMinor`, and a `getAmountMinor(data)` extractor; the
  contract only compares values it is handed.
- **First violation fails the run** with a `ProviderContractViolation`
  naming the failed check in a stable, machine-readable form (covered by
  a test: "names the failed check in a stable, machine-readable form").
- **Every run returns its evidence**: `{ checks, declarations }` — the
  list of checks that passed and the capability declarations honored.

## 2. Running it

```powershell
cd apps/backend
# the template's own suite (runs the full contract against itself)
pnpm run test:unit -- examples/extensions/example-pay/__tests__/example-pay.unit.spec.ts
# the harness's own suite (simulator + broken-provider fixtures + declaration rules)
pnpm run test:unit -- src/modules/payment-contract/__tests__/payment-contract.unit.spec.ts
```

Both run inside the normal unit task (the unit `testMatch` includes the
`examples/` glob), so CI runs them on every push. G16 evidence: the
focused runs were green (46 tests / exit 0, 18.439 s; 30 tests / exit 0,
9.021 s after the `data.amount` fix) and the full unit task was 192/192,
exit 0.

## 3. The capability declaration model

Two optional behaviors exist — **decline handling** and **signed
webhooks** — and every other check is unconditional. For each optional
capability the caller must pass an explicit declaration:

```ts
capabilities: {
  decline:        { supported: true },
  signedWebhooks: { supported: true },
}
// or, with a mandatory reason:
  decline: { supported: false, reason: "provider has no decline path; authorizations are synchronous" },
```

Rules (all enforced **before any check runs**, by input validation):

1. **No silent skips.** Omitting `capabilities` entirely, or a
   declaration that is not an object with a boolean `supported`, is an
   input error. There is no default that quietly drops a capability.
2. **Unsupported requires a non-empty reason.** A bare
   `{ supported: false }` is rejected.
3. **Supported requires the data to exercise it.** `decline: supported`
   with no `declineData` is rejected; `decline: unsupported` *with*
   `declineData` supplied is rejected as a contradiction.
4. **Declarations are returned with the checks.** Every run's result
   includes `declarations`, so an unsupported capability is visible in
   the recorded output — never inferred from a missing check.

## 4. The checks

### 4.1 Unconditional (run for every provider)

| Check | What it proves |
| --- | --- |
| `identifier` | `getIdentifier()` returns a non-empty string. |
| `initiate-integer-minor-units` | `initiatePayment` returns an id, a known status, a data blob, and the persisted amount is an **exact integer** equal to `expectedAmountMinor` (no float drift). |
| `authorize-success` | `authorizePayment` returns the caller-expected status. |
| `authorize-idempotent` | repeating authorize with the same idempotency key returns the same status (no double effect). |
| `payment-status-reflects-authorization` | `getPaymentStatus` agrees with the authorization outcome. |
| `capture-no-double-count` | capture moves the amount to exactly `expectedAmountMinor`; repeating the same capture does not double-count. |
| `payment-status-reflects-capture` | `getPaymentStatus` reports `CAPTURED` after capture. |
| `refund-over-capture-rejected` | refunding more than captured rejects. |
| `refund-nonpositive-rejected` | a zero-amount refund rejects. |
| `cancel-after-capture-rejected` | cancel after capture rejects. |
| `capture-before-authorize-rejected` | capture on a fresh, unauthorized session rejects. |

### 4.2 Conditional on `capabilities.decline`

| Declaration | Check executed | What it proves |
| --- | --- | --- |
| `supported: true` (with `declineData`) | `decline-stays-failed` | initiate with the decline data → authorize returns `ERROR`, and a retry **stays** `ERROR` (a failure never silently becomes a non-failure). |
| `supported: false` (with reason) | `decline-declared-unsupported` | pins the explicit declaration into the recorded output and rejects any contradiction (`declineData` present). No behavioral probe exists — see §7. |

### 4.3 Conditional on `capabilities.signedWebhooks`

| Declaration | Check executed | What it proves |
| --- | --- | --- |
| `supported: true` | `webhook-rejects-unverifiable-payload` | the provider implements `getWebhookActionAndData`, and a delivery with empty headers/raw body **throws** — an unverifiable delivery never resolves into an action. |
| `supported: false` | `webhook-declared-unsupported` | safety probe: if the provider *does* implement the handler, an unverifiable delivery must still throw or return `NOT_SUPPORTED` — never an applied action. |

A maximal run therefore executes 13 checks (11 unconditional + 2
conditional); the returned `checks` array names exactly the ones that
ran.

## 5. Unsupported-capability rules (summary)

- An unsupported capability is always **declared**, never omitted.
- It always produces a check in the output (`decline-declared-unsupported`
  or `webhook-declared-unsupported`), so reports show "declared
  unsupported (+ reason)" rather than an absent line.
- Where a safety probe is possible (webhooks), the harness runs it: an
  "unsupported" provider that nevertheless applies actions from an
  unverifiable delivery **fails** the declaration.
- Where no probe is possible (decline), the limitation is explicit —
  see §7.

## 6. Who declares what (G16 evidence)

| Provider | `decline` | `signedWebhooks` | Evidence |
| --- | --- | --- | --- |
| `example-pay` (template) | supported | supported | own suite: "passes every check with both capabilities declared supported" |
| `acme-pay` (Phase 4 copy) | supported | supported | copy's suite, 15/15 green (both before and after the `data.amount` fix) |
| `sim-payment` (simulator) | supported | supported | `payment-contract.unit.spec.ts` "passes every check of the full contract" |
| Official Stripe adapter | not run (see §7) | partial | `stripe-provider.unit.spec.ts` — offline-safe subset only (identity, `validateOptions`, signature rejection); full contract needs a sandbox → G2-G |

Declaration-model tests (all green): missing `capabilities` rejected;
unsupported-without-reason rejected; decline-supported without
`declineData` rejected; contradiction rejected; unsupported
declarations recorded as checks with their reasons; the webhook safety
probe fails a lying "unsupported" declaration. Plus broken-provider
fixtures: double-counting capture rejected, silent decline success
rejected, failure naming stable.

## 7. Known limitations of the harness

Stated explicitly so no test count is over-read:

1. **Decline has no negative probe.** There is no way to prove a
   provider *cannot* decline — `decline-declared-unsupported` only pins
   the declaration and rejects contradictions. A provider lying about
   decline support would pass that one check (it would be caught only
   by its own behavioral tests or HTTP acceptance).
2. **`data.amount` main-units correctness is HTTP-level, not a harness
   check.** The defect the G16 exercise found (webhook result echoing
   minor units where `processPaymentWorkflow` captures main units) is
   outside the harness: the harness never runs the workflow. It is now
   covered by (a) the unit assertion `data.amount === 10.5` in the
   template and copy suites, and (b) the acceptance suite's webhook
   lifecycle scenario (§8). Other workflow-level unit contracts have the
   same boundary.
3. **Signature scheme correctness is per-provider, not compared.** The
   harness checks that an *unverifiable* delivery is rejected; it does
   not validate a provider's header name, algorithm, or fixture
   correctness — those are each provider's own unit tests (the template
   has 5 signature-scheme tests).
4. **Registration, region offering, dedup, and order recovery are not
   harness checks** — they need a booted backend and a database. They
   live in the HTTP acceptance pattern (8 scenarios, documented in
   `docs/G16_PROVIDER_DEVELOPER_GUIDE.md` §4).
5. **The Stripe adapter is not fully conformance-tested.** Running the
   full contract against it requires a sandbox — **G2-G, which was
   BLOCKED / NOT TESTED when this document was written and has since
   been executed (2026-12-05, 6/6 PASS, test mode; see
   `docs/G2_SANDBOX_VALIDATION.md`)**; only the offline-safe subset runs
   locally in this harness.
6. **One reference provider is not a population.** All evidence is for
   `example-pay`/`acme-pay` and the simulator. The contract's claim is
   that the checks encode the invariants the stack relies on — not that
   every possible provider passes them.

## 8. What conformance does NOT substitute for

- HTTP acceptance (real boot, real webhook pipeline, real
  `processPaymentWorkflow`, disposable database) — the pattern in
  `docs/G16_PROVIDER_DEVELOPER_GUIDE.md` §4.
- The full regression battery before calling a change done (guide §10).
- **Real Stripe sandbox validation (G2-G) — DONE 2026-12-05, 6/6 PASS
  (test mode), `docs/G2_SANDBOX_VALIDATION.md`; Gate 3 moved FAIL →
  PASS (local, test-mode). Still open: live mode, 3DS/redirect, disputes.
  OpenShop remains NOT LAUNCH-READY on other gates (8/12 UNVERIFIED,
  10/11 PARTIAL). G9 passing does not by itself change Gate 3.**
