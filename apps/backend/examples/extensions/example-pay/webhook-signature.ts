import { createHmac, timingSafeEqual } from "crypto"

/**
 * Webhook signature scheme for the OpenShop example payment provider
 * (G16 reference extension).
 *
 * This is deliberately its own scheme — different header name, different
 * payload format, and its own module — so it shares no code with the
 * payment simulator (`src/modules/sim-payment/webhook-signature.ts`) or
 * with Stripe. The point of the reference provider is to prove the
 * extension boundary works for provider-owned code, not to reuse
 * anyone else's.
 *
 * Scheme: the header carries the hex-encoded HMAC-SHA256 of the exact
 * raw request body, keyed with the provider's webhook secret:
 *
 *   x-example-pay-signature: <64 hex chars>
 *
 * There is no timestamp in this scheme. Replay protection for this
 * provider comes from the webhook pipeline's insert-first event journal
 * (`src/modules/payment-events`): a redelivered event id is acknowledged
 * without being applied twice. A production provider that needs
 * timestamp-based replay windows must add them in its own scheme.
 *
 * This provider never moves money: it is a seam proof. The signature
 * exists so the webhook security contract (reject-before-parse,
 * constant-time comparison) is exercised honestly.
 */

export const EXAMPLE_SIGNATURE_HEADER = "x-example-pay-signature"

export type ExampleSignatureResult =
  | { valid: true }
  | { valid: false; reason: string }

/** Compute the `<hex>` signature value for a raw body. */
export function signExamplePayload(
  rawBody: string | Buffer,
  secret: string
): string {
  return createHmac("sha256", secret).update(rawBody).digest("hex")
}

/**
 * Verify a delivery against the raw body. Returns a structured result
 * instead of throwing so the caller decides the error class; nothing
 * about the body is trusted until this returns `{ valid: true }`.
 */
export function verifyExampleSignature(options: {
  rawBody: string | Buffer
  header: string | undefined
  secret: string
}): ExampleSignatureResult {
  const { rawBody, header, secret } = options

  if (!header || typeof header !== "string" || !header.trim()) {
    return { valid: false, reason: "missing signature header" }
  }
  if (!secret) {
    // No secret configured: verification cannot succeed, so every
    // delivery is rejected rather than accepted unauthenticated.
    return { valid: false, reason: "no webhook secret configured" }
  }

  const expected = signExamplePayload(rawBody, secret)
  const provided = header.trim().toLowerCase()

  if (!/^[0-9a-f]{64}$/.test(provided)) {
    return { valid: false, reason: "signature is not a 64-char hex digest" }
  }

  const expectedBuf = Buffer.from(expected, "hex")
  const providedBuf = Buffer.from(provided, "hex")
  const matches =
    expectedBuf.length === providedBuf.length &&
    timingSafeEqual(expectedBuf, providedBuf)

  if (!matches) {
    return { valid: false, reason: "signature mismatch" }
  }
  return { valid: true }
}
