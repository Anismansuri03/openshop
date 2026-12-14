import { signExamplePayload } from "./webhook-signature"

/**
 * Deterministic fixtures for example-pay webhook deliveries (G16).
 *
 * Tests use these to reproduce every webhook scenario — valid,
 * duplicate, invalid signature, amount mismatch, stale — offline,
 * without credentials, with predictable event identifiers. The event
 * format is provider-owned; nothing outside this provider parses it.
 */

export type ExampleEventType =
  | "example.payment.succeeded"
  | "example.payment.failed"
  | "example.payment.canceled"

export type BuildExampleEventOptions = {
  type: ExampleEventType
  /**
   * Medusa payment session id the event applies to (the field every
   * provider uses to re-associate an external event with a local
   * session).
   */
  sessionId: string
  /** Provider reference (the `exm_*` id of that session). */
  reference: string
  /** Amount in integer minor units; checked against the session state. */
  amountMinor?: number
  /** Currency code; checked against the session state when present. */
  currencyCode?: string
  /** Predictable event id; defaults to `exm_evt_<reference>`. */
  eventId?: string
}

/** Build an unsigned example-pay event object. */
export function buildExampleEvent(
  options: BuildExampleEventOptions
): Record<string, unknown> {
  const event: Record<string, unknown> = {
    id: options.eventId ?? `exm_evt_${options.reference}`,
    type: options.type,
    session_id: options.sessionId,
    reference: options.reference,
  }
  if (options.amountMinor !== undefined) {
    event.amount = options.amountMinor
  }
  if (options.currencyCode !== undefined) {
    event.currency_code = options.currencyCode
  }
  return event
}

/**
 * Sign the exact JSON bytes that will be sent over HTTP. The route
 * verifies against `req.rawBody`, so tests must sign the same string
 * they POST.
 */
export function signExampleEvent(
  rawBody: string,
  secret: string
): string {
  return signExamplePayload(rawBody, secret)
}
