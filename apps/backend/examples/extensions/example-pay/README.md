# example-pay — reference payment provider (G16)

A standalone, credential-free payment provider that demonstrates the
OpenShop extension seam end to end (docs/EXTENSIBILITY.md). It never
contacts a network, never settles money, and refuses to boot in
production unless `ENABLE_EXAMPLE_PAY_PROVIDER=true` explicitly
acknowledges that payments through it are not real.

This directory is a **copy source**, not a deployed provider: it is not
registered at rest. To add a provider, follow
`docs/G16_PROVIDER_DEVELOPER_GUIDE.md` — the short version:

1. Copy this directory (for example to `apps/backend/src/extensions/acme-pay/`).
2. Change `static identifier` in `services/example-pay.ts` — this sets
   the container key `pp_<identifier>_<id>` that core code, the webhook
   allowlist, and the storefront display map all use.
3. Register the copy in `apps/backend/medusa-config.ts`
   (`paymentProviders` array) with its own `id`.
4. If it receives webhooks: add one line to `WEBHOOK_PROVIDERS` in
   `apps/backend/src/lib/payment-webhooks.ts`.
5. Add one `paymentInfoMap` entry in
   `apps/storefront/src/lib/constants.tsx` (title + icon).
6. Offer it in a region (data operation, no code).
7. Run the conformance harness against it (see below).

What stays private to this provider when you copy it (no rename
required): the state key `data.example_pay`, the event prefix
`example.payment.*`, and the signature header `x-example-pay-signature`.
Those are parsed only by this provider's own code, only on its own
webhook path, only inside sessions it owns — they cannot collide with
other providers.

## Files

| File | Role |
| --- | --- |
| `index.ts` | Module entry: `export default { services: [ExamplePayProvider] }` (upstream loader contract). |
| `services/example-pay.ts` | The provider: state machine, money math, webhook handling, `validateOptions`. |
| `webhook-signature.ts` | Its own HMAC-SHA256 signature scheme (independent of sim-payment and Stripe). |
| `webhook-fixtures.ts` | Deterministic signed-event helpers for tests. |
| `__tests__/example-pay.unit.spec.ts` | Conformance run + signature tests (runs in the backend unit suite). |

## Conformance

The provider ships its own run of the provider-neutral contract suite:

```bash
cd apps/backend
pnpm run test:unit -- examples/extensions/example-pay/__tests__/example-pay.unit.spec.ts
```

The suite calls `runPaymentProviderContract`
(`src/modules/payment-contract/contract.ts`) with explicit capability
declarations — capabilities this provider does not implement are
declared unsupported with a reason, never silently skipped
(docs/G16_CONFORMANCE_TESTING.md).

## Webhook scheme

```
x-example-pay-signature: <hex HMAC-SHA256 of the raw body>
```

No timestamp in the scheme: replay protection comes from the webhook
pipeline's insert-first event journal (a redelivered event id is
acknowledged without being applied twice). A production provider that
needs timestamp-based replay windows must add them in its own scheme.

## What this provider is not

- Not a payment method: no credential, no network client, no external
  reference ids — every record is local session state.
- Not proof that any particular third-party provider will work: it
  proves the seam for the flows the G16 exercise runs
  (docs/G16_EXTENSIBILITY_AUDIT.md §9 lists what is not claimed).
- G2-G (real Stripe sandbox validation) was BLOCKED / NOT TESTED when
  this document was written; it has since been executed (2026-12-05,
  6/6 PASS, test mode), Gate 3 moved FAIL → PASS (local, test-mode) —
  `docs/G2_SANDBOX_VALIDATION.md`. OpenShop remains NOT LAUNCH-READY
  (gates 8/12 UNVERIFIED, 10/11 PARTIAL). Nothing here changes that.
