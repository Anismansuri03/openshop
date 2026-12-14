# G2-G — Stripe Sandbox Validation: EXECUTED — 6/6 PASS

> **Status: EXECUTED against a real Stripe test-mode account — 6/6 items
> PASS.** Account `acct_1Uj8nVAX2qGyUepS` (sandbox "New business A",
> `livemode:false` throughout). Credentials came from the repository owner
> and live only in local `.env` files; no key, `whsec_…`, or full
> `sk_test_…`/`pk_test_…` value appears in this document or in git.
> Two genuine findings were raised during execution and are recorded in
> §3 — one fixed, one an upstream limitation.

## 1. Environment and method

| Aspect | Value |
| --- | --- |
| Stripe account | `acct_1Uj8nVAX2qGyUepS` (test mode, `livemode:false`) |
| Stripe CLI | v1.56.0, device login approved in-session |
| Forwarder | `stripe listen` → `http://localhost:9000/webhooks/stripe` |
| Backend | `pnpm -w run backend:dev`, ready on :9000 in 39,592 ms |
| Raw card data API | **disabled on this account (HTTP 402)** → official test tokens (`pm_card_visa`, `pm_card_visa_chargeDeclined`) used instead of a raw PAN |
| Manual capture | `capture_method:manual`; captured via `/v1/payment_intents/{id}/capture` (direct `/v1/charges/{id}/capture` returns 400) |
| Secrets | parsed in-process only; never echoed, never committed |

## 2. Checklist — all six items

### Item 1 — Configuration: **PASS**

- `pp_stripe_stripe` present and `is_enabled` in `payment_provider`, plus 7
  regional methods; **no simulator fallback** on the Stripe path.
- `GET /store/payment-providers?region_id=reg_01M5DEN12B7TW5EVJ414FD3Z76`
  returns **9 providers** including `pp_stripe_stripe` (Europe region
  enabled for Stripe via local `region_payment_provider` rows).

### Item 2 — Checkout (real authorization → capture): **PASS**

- PaymentIntent `pi_3UjFF3AX2qGyUepS3u4e31Z8` — €20.00 (2000 eur),
  `livemode:false`, `capture_method:manual`.
- Confirm → `requires_capture`, charge `ch_3UjFF3AX2qGyUepS3win3wPS`,
  payment method `pm_1UjFGQAX2qGyUepSXaDZYqYB`.
- Capture → `succeeded`, `amount_received:2000`.
- Cart `cart_01M92RE0W920012B8VEDC5MKXQ` → order `order_01M92RHZA2QJX50Y0HWHM4ZV60`
  (display_id 2, total 20 eur); local payment `pay_01M92RJ09R812QRMB263EZ54XD`
  with `captured_at` set; session `payses_01M92RE3ZC6H0M8DZG5ZYEHSFW`;
  collection `pay_col_01M92RE3VNK9E1Y6MAQYE50A6P`.

### Item 3 — Signed webhook (Stripe-originated): **PASS**

Deliveries originating from Stripe's servers, forwarded by the CLI:

| Event | Type | Response |
| --- | --- | --- |
| `evt_3UjFF3AX2qGyUepS34kdXV0k` | `payment_intent.created` | 200 |
| `evt_3UjFF3AX2qGyUepS3vIe6aqU` | `payment_intent.succeeded` | 200 |
| `evt_3UjGaGAX2qGyUepS26cp6m1x` | `payment_intent.succeeded` | 200 |
| `evt_3UjGaGAX2qGyUepS2VaZJUj5` | `charge.refunded` | 200 |
| `evt_3UjGY2AX2qGyUepS3pIa8BMS` | `payment_intent.payment_failed` | 200 (`action:"failed"`) |

Negative probes: bad secret → **400**; malformed signature → **400**;
missing signature → **400**. Replay of a journaled event → 200
`{received:true,duplicate:true}`; redelivery of the same payload →
`{received:true,duplicate:true}`. Journal holds **exactly 1 row per
`event_id`**, `SELECT … GROUP BY event_id HAVING count(*)>1` → **[]**.

**Out-of-order / no-regression — PASS.** With the listener paused, real
Stripe events were delivered newest-first:

- `pi_3UjGkDAX2qGyUepS2WZ5Db6H`: `succeeded` → `captured`, then the older
  `created` → `pending`, then `amount_capturable_updated` → `authorized`;
  session ended `authorized` with `captured_at` set; cart completed to
  `order_01M92XYHN0781QADHECR9Y0WYP` (total 20).
- Stricter probe on `pi_3UjGjnAX2qGyUepS0FSX5Aci` (its `created` event had
  never been delivered): `succeeded` first (`captured`), then the older
  `created` (`pending`) — session **stayed `authorized`**, no regression.
  Journal: `evt_3UjGjnAX2qGyUepS0d5eiZ2n | captured`,
  `evt_3UjGjnAX2qGyUepS0kCnf314 | pending`.

### Item 4 — Refund (both sides): **PASS**

Refund issued **through Medusa** so both ledgers record it:

- Order `order_01M92XBM6V69614989H8JTWJGT`, payment `pay_01M92XBMRSYBGCJA467QDD05XS`,
  PI `pi_3UjGaGAX2qGyUepS2hCQ9NXR`.
- `POST /admin/payments/{id}/refund` → **200**, local refund
  `ref_01M92XDJ1G3VQ36K8PT5N8WCE8` (amount 20).
- Stripe side: refund `re_3UjGaGAX2qGyUepS2wuagXOQ`, `status:succeeded`,
  `amount:2000 eur` (1 refund on the charge).
- Webhook `evt_3UjGaGAX2qGyUepS2VaZJUj5` (`charge.refunded`) → **200**.
- Reconciliation after refund: `in_sync` — run `rec_7cfbf54f-4ca1-4201-906c-963d74c8ea3f`,
  repeat run `rec_00f40611-9535-4cc1-bb51-a26467a86f4f` (distinct run ids,
  identical classification).

### Item 5 — Declining card: **PASS**

- PI `pi_3UjGY2AX2qGyUepS31WXYJOA`, token `pm_card_visa_chargeDeclined`
  (official decline token; `pm_card_declined` is not a valid token here).
- Confirm → **402** `card_error` / `card_declined` / `generic_decline`
  ("Your card was declined."); PI stays `requires_payment_method`,
  `amount_received: 0`.
- `POST /store/carts/{id}/complete` → **400** `not_allowed`.
- Order count **2 → 2** — no order, no false success.
- Stripe emitted `payment_intent.payment_failed` `evt_3UjGY2AX2qGyUepS3pIa8BMS`
  (and `charge.failed`); delivered → 200 `action:"failed"`, session → `error`,
  journal row `processed | failed`. Redelivery → `duplicate:true`.

> Honesty note: the first delivery attempt failed because `stripe listen`
> had died at 02:39:57 with a transient DNS error
> (`lookup api.stripe.com: no such host`). The event was **not** lost — it
> was fetched from Stripe's events API and re-delivered with a valid
> signature. This was an infrastructure failure, not a product result.

### Item 6 — Induced drift report (no money movement): **PASS**

- Local session amount for `payses_01M92XYDGZMC2D1EF5KWMJ9PSY` mutated
  20 → 19 directly in the test DB (drift injection).
- `POST /admin/payments/pay_01M92XYH91V5BPFP3EJV8RSFPC/reconcile` → 200,
  `classification: amount_mismatch`, run `rec_fea32155-ca04-41dd-b11b-27654d1da4ef`,
  details: *"Payment amount and payment-session amount differ locally."*
- **No money moved**: Stripe PI still `succeeded`, `amount 2000`,
  `amount_received 2000`; charge `succeeded`, `refunded:false`,
  `captured:true`.
- Restored 19 → 20; re-run → `in_sync` (`rec_8fd9b16b-1e05-4943-874b-de75da100738`).

## 3. Findings raised during execution

### F-G2G-1 — reconciliation reported `status_mismatch` on every captured payment (FIXED)

**Observed:** runs `rec_0256a71b-…`, `rec_c062d455-…`, `rec_4ba01e85-…`,
`rec_b996aabe-…` all returned `status_mismatch` with local
`session_status:"authorized"`, `payment_captured:true`, provider `captured`.

**Root cause (traced to upstream source, not test noise):** in
`@medusajs/payment@2.21.2` `dist/services/payment-module.js`,
`authorizePaymentSession_` (L277-279) normalizes `CAPTURED` → `AUTHORIZED`,
and `capturePaymentFromProvider_` (L407-432) only writes
`payment.captured_at` — so `payment_session.status` **legitimately never
becomes `captured`**. `classifyReconcile` compared the raw session status
against the provider and therefore flagged every successfully captured
payment as drift. The unit test had encoded the same wrong assumption
(`localStatus:"captured"`, a state real Medusa never produces).

**Fix:** `apps/backend/src/lib/payment-reconcile.ts` now derives the
effective local status from `payment.captured_at`, and distinguishes
`capture_mismatch` (provider captured, no local capture recorded) from
`status_mismatch`. **+2 regression tests** in
`payment-reconcile.unit.spec.ts` covering the real
`authorized` + `captured_at` set + provider `captured` case and the
genuine inverse.

**Verified live:** `rec_7cfbf54f-…` and `rec_00f40611-…` → `in_sync`,
"In sync: local and provider both report "captured", capture recorded.",
repeat-safe with distinct run ids.

### F-G2G-2 — `charge.refunded` classifies `not_supported` (UPSTREAM LIMITATION — not fixed)

**Observed:** a refund issued directly at Stripe
(`re_3UjFF3AX2qGyUepS3HS0KG4h`) produced journal row
`evt_3UjFF3AX2qGyUepS3cfuNivI | processed | not_supported`, and the local
`refund` table for `pay_01M92RJ09R812QRMB263EZ54XD` stayed **empty**.

**Root cause (confirmed in source):**
`@medusajs/payment-stripe/dist/core/stripe-base.js`
`getWebhookActionAndData` (L418-499) switches over
`payment_intent.*` event types only and has **no `charge.refunded` case**;
it falls through to `default: return { action: PaymentActions.NOT_SUPPORTED }`.

**Impact and mitigation:** refunds **initiated inside Medusa** are recorded
on both sides correctly (item 4 proves this end to end). A refund made
**directly in the Stripe dashboard/API** is acknowledged (200) and journaled,
but **not applied locally** — reconciliation remains the mechanism that
would surface the resulting divergence. This is an upstream adapter gap,
not a defect in OpenShop's provider-neutral pipeline; it is recorded here
rather than papered over. Not patched: the file is vendored
`node_modules` content under a pinned version.

## 4. Regression status after the fix

| Suite | Result |
| --- | --- |
| `test:unit` | **194/194**, 13 suites, exit 0 (was 192; +2 F-G2G-1 regression tests) |
| `test:integration:http` | **47/47**, 6 suites, exit 0 |
| `test:integration:migrate` | **8/8**, 2 suites, exit 0 |
| storefront `test` | **95/95**, 9 files, exit 0 |
| backend `lint` | exit 0 — 0 errors, 30 warnings (pre-existing) |
| **Total** | **344** (was 342) |

Run environment note: the HTTP/migrate suites read connections from
`DB_HOST/DB_PORT/DB_USERNAME/DB_PASSWORD` and ignore `DATABASE_URL`
(`docs/local-development.md`), and are run with `STRIPE_*` blanked —
`.github/workflows/ci.yml` provides no Stripe credentials, and g2-payment
test 10 asserts the Stripe provider is **absent** when unconfigured. Two
environment pitfalls were hit and are recorded so they are not
re-discovered: (a) the suite databases must be created **and seeded** with
the app's own `db:migrate` beforehand, or every test fails at fixture
lookup with `Cannot read properties of undefined (reading 'id')`; (b)
`cmd.exe` drops empty environment variables, so blanking `STRIPE_*` must be
done with `shell:false` or the real key is silently re-read from `.env`.

## 5. Databases and teardown

- Suite DBs (`openshop_sprint3_order_lifecycle`, `openshop_sprint3_tax_regression`,
  `openshop_sprint3_rate_limit`, `openshop_g3_tax_config`,
  `openshop_g5_dev_payment`, `openshop_g2_payment`) created and seeded via
  the checked `db:migrate` wrapper, exit 0 each; the runner self-drops them.
- Local dev DB (`maison_public_local`) received only additive
  `region_payment_provider` rows and the test transactions above; the
  induced amount drift was **restored** (19 → 20) and re-verified `in_sync`.
- Ports 8000/9000 released at teardown; Stripe CLI stopped.

## 6. Gate impact

- **G2-G: PASS (6/6)** — executed against a real Stripe test-mode account.
- **Gate 3 (real payments safely):** the G2-G blocker is cleared. The gate
  verdict is restated in the roadmap/readiness report; this document no
  longer supports a FAIL on G2-G grounds.
- Not covered here and still out of scope: 3DS/redirect flows, disputes,
  payouts, settlement (G2-H), live-mode operation.

## 7. If/when credentials change

Credentials live only in local `.env` files and are never committed. To
re-run: stage `STRIPE_API_KEY` + `STRIPE_MODE=test` +
`STRIPE_WEBHOOK_SECRET` in `apps/backend/.env` and
`NEXT_PUBLIC_STRIPE_KEY` in `apps/storefront/.env`, start
`stripe listen --forward-to http://localhost:9000/webhooks/stripe`, then
re-execute items 1–6 and replace the evidence tables above.
