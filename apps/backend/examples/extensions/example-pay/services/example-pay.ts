import { randomUUID } from "crypto"
import {
  AbstractPaymentProvider,
  MedusaError,
  PaymentActions,
  PaymentSessionStatus,
} from "@medusajs/framework/utils"
import type {
  AuthorizePaymentInput,
  AuthorizePaymentOutput,
  BigNumberValue,
  CancelPaymentInput,
  CancelPaymentOutput,
  CapturePaymentInput,
  CapturePaymentOutput,
  CreateAccountHolderInput,
  CreateAccountHolderOutput,
  DeleteAccountHolderInput,
  DeleteAccountHolderOutput,
  DeletePaymentInput,
  DeletePaymentOutput,
  GetPaymentStatusInput,
  GetPaymentStatusOutput,
  InitiatePaymentInput,
  InitiatePaymentOutput,
  ProviderWebhookPayload,
  RefundPaymentInput,
  RefundPaymentOutput,
  RetrieveAccountHolderInput,
  RetrieveAccountHolderOutput,
  RetrievePaymentInput,
  RetrievePaymentOutput,
  UpdatePaymentInput,
  UpdatePaymentOutput,
  WebhookActionResult,
} from "@medusajs/framework/types"
import {
  EXAMPLE_SIGNATURE_HEADER,
  verifyExampleSignature,
} from "../webhook-signature"

/**
 * OpenShop example payment provider (G16 reference extension).
 *
 * A standalone, credential-free provider that proves the extension
 * boundary in docs/EXTENSIBILITY.md: it implements the upstream
 * IPaymentProvider contract, keeps its state in its own namespaced blob,
 * verifies its own webhook signature scheme, and requires no edits to
 * core checkout, order, payment-lifecycle, or existing provider code.
 *
 * It can never move money: there is no network client, no credential,
 * and no external reference — every "provider record" is local state.
 * Copy this directory to build a real provider
 * (docs/G16_PROVIDER_DEVELOPER_GUIDE.md).
 *
 * Behavior summary:
 *  - initiate: session state `initiated`, status PENDING;
 *  - authorize: synchronous success -> `authorized` (AUTHORED), except a
 *    session initiated with `data.decline === true`, which fails with
 *    ERROR and STAYS failed on retry (honest failure);
 *  - capture: `authorized` -> `captured`, never additive, idempotent on
 *    repeat; capture before authorization REJECTS;
 *  - refund: integer minor units, sum of refunds can never exceed the
 *    captured amount; non-positive refunds REJECT;
 *  - cancel: `initiated`/`authorized` -> `canceled`; cancel after
 *    capture REJECTS;
 *  - webhooks: own HMAC scheme over the raw body (see
 *    webhook-signature.ts), advance-only transitions, stale/foreign
 *    events acknowledged with zero writes.
 */

/** Local non-production fallback; never a credential (see validateOptions). */
export const EXAMPLE_LOCAL_WEBHOOK_SECRET = "example-pay-local-webhook-secret"

export type ExamplePayOptions = {
  webhookSecret?: string
}

type ExampleStateName =
  | "initiated"
  | "authorized"
  | "captured"
  | "refunded"
  | "canceled"
  | "error"

/** The provider's private record, stored under `data.example_pay`. */
type ExamplePayState = {
  example: true
  provider: string
  id: string
  state: ExampleStateName
  decline: boolean
  amount_minor: number
  currency_code: string
  captured_minor: number
  refunded_minor: number
  refunds: Array<{ id: string; amount_minor: number }>
  capture_keys: string[]
  created_at: string
  updated_at: string
}

type ExamplePayData = {
  example_pay?: ExamplePayState
}

/** Event types this provider understands; anything else is NOT_SUPPORTED. */
export const EXAMPLE_WEBHOOK_EVENT_TYPES = new Set<string>([
  "example.payment.succeeded",
  "example.payment.failed",
  "example.payment.canceled",
])

/** Shape of a signed example-pay delivery (provider-owned format). */
type ExampleWebhookEvent = {
  id: string
  type: string
  session_id: string
  reference: string
  amount?: number
  currency_code?: string
}

/** The slice of a payment session the webhook handler reads. */
export type ExampleWebhookSession = {
  id: string
  data: Record<string, unknown> | null
  provider_id: string
  /**
   * The session amount in Medusa MAIN units (BigNumber). The webhook
   * result must echo THIS value as `data.amount` — processPaymentWorkflow
   * captures exactly that figure, and echoing minor units instead makes
   * the capture exceed the authorization (G16 evidence run caught this).
   */
  amount: BigNumberValue
}

/** Internal payment-session service exposed on the provider cradle. */
export type ExampleSessionService = {
  retrieve(
    id: string,
    config?: Record<string, unknown>
  ): Promise<ExampleWebhookSession>
  update(input: {
    id: string
    data: Record<string, unknown>
  }): Promise<unknown>
}

function isNotFoundError(error: unknown): boolean {
  const err = error as { type?: string; name?: string } | null
  return (
    err?.type === MedusaError.Types.NOT_FOUND ||
    err?.name === MedusaError.Types.NOT_FOUND
  )
}

/* ------------------------------------------------------------------ *
 * Currency minor-unit helpers (integer money math, example scope)
 * ------------------------------------------------------------------ */

/**
 * ISO-4217 zero-decimal currencies. The example ships the 0/2/3-decimal
 * sets so no supported currency mis-converts; a real provider must keep
 * this table current or delegate conversion to its own provider API.
 */
const ZERO_DECIMAL_CURRENCIES = new Set([
  "bif", "clp", "djf", "gnf", "jpy", "kmf", "krw", "mga", "pyg", "rwf",
  "ugx", "vnd", "vuv", "xaf", "xof", "xpf",
])
const THREE_DECIMAL_CURRENCIES = new Set([
  "bhd", "iqd", "jod", "kwd", "lyd", "omr", "tnd",
])

/** ISO-4217 minor-unit exponent for a currency code. */
export function currencyExponent(currencyCode: string): number {
  const code = currencyCode.toLowerCase()
  if (ZERO_DECIMAL_CURRENCIES.has(code)) {
    return 0
  }
  if (THREE_DECIMAL_CURRENCIES.has(code)) {
    return 3
  }
  return 2
}

/**
 * Convert a Medusa main-unit amount (decimal) to integer minor units.
 * This is the single boundary conversion; everything else is integer math.
 */
export function toMinorUnits(value: unknown, currencyCode: string): number {
  let numeric: number
  if (typeof value === "number") {
    numeric = value
  } else if (typeof value === "string") {
    numeric = Number(value)
  } else if (value && typeof value === "object") {
    const candidate = value as {
      raw?: { value?: unknown }
      value?: unknown
      toNumber?: () => number
    }
    if (candidate.raw?.value !== undefined) {
      return toMinorUnits(candidate.raw.value, currencyCode)
    }
    if (candidate.value !== undefined) {
      return toMinorUnits(candidate.value, currencyCode)
    }
    if (typeof candidate.toNumber === "function") {
      numeric = candidate.toNumber()
    } else {
      return NaN
    }
  } else {
    return NaN
  }
  if (!Number.isFinite(numeric)) {
    return NaN
  }
  return Math.round(numeric * 10 ** currencyExponent(currencyCode))
}

/* ------------------------------------------------------------------ *
 * State access (namespaced blob on the payment session)
 * ------------------------------------------------------------------ */

function readState(
  data: Record<string, unknown> | undefined
): ExamplePayState {
  const state = (data as ExamplePayData | undefined)?.example_pay
  if (!state || typeof state !== "object" || typeof state.state !== "string") {
    throw new MedusaError(
      MedusaError.Types.UNEXPECTED_STATE,
      "Example payment provider: payment data is missing the example_pay " +
        "state. This payment was not created by this provider."
    )
  }
  return state
}

function withState(
  data: Record<string, unknown> | undefined,
  state: ExamplePayState
): Record<string, unknown> {
  return { ...(data ?? {}), example_pay: state }
}

function touch(state: ExamplePayState): void {
  state.updated_at = new Date().toISOString()
}

function statusFor(state: ExamplePayState): PaymentSessionStatus {
  switch (state.state) {
    case "initiated":
      return PaymentSessionStatus.PENDING
    case "authorized":
      return PaymentSessionStatus.AUTHORIZED
    case "captured":
    case "refunded":
      return PaymentSessionStatus.CAPTURED
    case "canceled":
      return PaymentSessionStatus.CANCELED
    case "error":
      return PaymentSessionStatus.ERROR
    default:
      return PaymentSessionStatus.ERROR
  }
}

export class ExamplePayProvider extends AbstractPaymentProvider<ExamplePayOptions> {
  static identifier = "example-pay"

  protected options_: ExamplePayOptions

  constructor(cradle: Record<string, unknown>, config: ExamplePayOptions) {
    super(cradle, config)
    // Non-production runs fall back to a well-known local value (same
    // pattern as the simulator's registration entry) so first-run and
    // tests need no setup. In production validateOptions has already
    // required a real secret; if that guard was bypassed, the empty
    // string makes every delivery fail verification (fail closed).
    const fallback =
      (process.env.NODE_ENV || "development") === "production"
        ? ""
        : EXAMPLE_LOCAL_WEBHOOK_SECRET
    this.options_ = {
      webhookSecret: config?.webhookSecret || fallback,
    }
  }

  /**
   * Runs eagerly when the payment module loads the provider — the single
   * place that can refuse registration before any payment exists.
   *
   * The parameter type mirrors AbstractPaymentProvider.validateOptions
   * (`Record<any, any>`) so the static override type-checks.
   */
  static validateOptions(options?: Record<any, any>): void {
    const secret = options?.webhookSecret
    const isProduction = (process.env.NODE_ENV || "development") === "production"

    if (isProduction) {
      // This provider can never move money: refuse production unless the
      // deployment explicitly acknowledges that (pattern: the simulator
      // and the development provider).
      if (process.env.ENABLE_EXAMPLE_PAY_PROVIDER !== "true") {
        throw new MedusaError(
          MedusaError.Types.NOT_ALLOWED,
          "The example payment provider (identifier example-pay) only proves the " +
            "extension seam and never processes real money, so it refuses to run in " +
            "production. Remove its registration entry from medusa-config.ts, or set " +
            "ENABLE_EXAMPLE_PAY_PROVIDER=true to acknowledge that payments through it " +
            "are not real."
        )
      }
      if (typeof secret !== "string" || !secret.trim()) {
        throw new MedusaError(
          MedusaError.Types.NOT_ALLOWED,
          "Example payment provider: options.webhookSecret must be a non-empty " +
            "string in production (set EXAMPLE_PAY_WEBHOOK_SECRET). The value is " +
            "never printed."
        )
      }
      return
    }

    if (
      secret !== undefined &&
      (typeof secret !== "string" || !secret.trim())
    ) {
      throw new MedusaError(
        MedusaError.Types.INVALID_DATA,
        "Example payment provider: options.webhookSecret must be a non-empty " +
          "string when provided."
      )
    }
  }

  async initiatePayment(
    input: InitiatePaymentInput
  ): Promise<InitiatePaymentOutput> {
    const amountMinor = toMinorUnits(input.amount, input.currency_code)
    if (!Number.isFinite(amountMinor)) {
      throw new MedusaError(
        MedusaError.Types.INVALID_DATA,
        `Example payment provider: invalid amount for initiation (${String(
          input.amount
        )}).`
      )
    }

    const idempotencyKey = input.context?.idempotency_key
    const existing = (input.data as ExamplePayData | undefined)?.example_pay
    if (existing && idempotencyKey && existing.id === idempotencyKey) {
      // Duplicate initiation for the same session: return current state.
      return {
        id: existing.id,
        data: withState(input.data, existing),
        status: statusFor(existing),
      }
    }

    const now = new Date().toISOString()
    const state: ExamplePayState = {
      example: true,
      provider: "example-pay",
      id: idempotencyKey ?? `exm_${randomUUID()}`,
      state: "initiated",
      decline:
        (input.data as { decline?: unknown } | undefined)?.decline === true,
      amount_minor: amountMinor,
      currency_code: input.currency_code.toLowerCase(),
      captured_minor: 0,
      refunded_minor: 0,
      refunds: [],
      capture_keys: [],
      created_at: now,
      updated_at: now,
    }

    return {
      id: state.id,
      data: withState(input.data, state),
      status: PaymentSessionStatus.PENDING,
    }
  }

  async authorizePayment(
    input: AuthorizePaymentInput
  ): Promise<AuthorizePaymentOutput> {
    const state = readState(input.data)

    if (
      state.state === "authorized" ||
      state.state === "captured" ||
      state.state === "refunded"
    ) {
      // Duplicate authorization: idempotent no-op, same status back.
      return { data: withState(input.data, state), status: statusFor(state) }
    }
    if (state.state === "canceled") {
      throw new MedusaError(
        MedusaError.Types.UNEXPECTED_STATE,
        "Example payment provider: cannot authorize a canceled payment."
      )
    }
    if (state.state === "error") {
      // A declined payment stays declined on retries: idempotent failure.
      return {
        data: withState(input.data, state),
        status: PaymentSessionStatus.ERROR,
      }
    }

    // state === "initiated"
    if (state.decline) {
      state.state = "error"
      touch(state)
      return {
        data: withState(input.data, state),
        status: PaymentSessionStatus.ERROR,
      }
    }
    state.state = "authorized"
    touch(state)
    return {
      data: withState(input.data, state),
      status: PaymentSessionStatus.AUTHORIZED,
    }
  }

  async capturePayment(
    input: CapturePaymentInput
  ): Promise<CapturePaymentOutput> {
    const state = readState(input.data)
    const idempotencyKey = input.context?.idempotency_key

    if (state.state === "canceled" || state.state === "error") {
      throw new MedusaError(
        MedusaError.Types.UNEXPECTED_STATE,
        `Example payment provider: cannot capture a ${state.state} payment.`
      )
    }
    if (state.state === "refunded") {
      throw new MedusaError(
        MedusaError.Types.UNEXPECTED_STATE,
        "Example payment provider: cannot capture a refunded payment."
      )
    }
    if (state.state === "initiated") {
      throw new MedusaError(
        MedusaError.Types.UNEXPECTED_STATE,
        "Example payment provider: cannot capture a payment before authorization."
      )
    }
    if (state.state === "captured") {
      // Already captured: idempotent and NEVER additive, whatever key
      // the repeat carries. Recorded for audit only.
      if (idempotencyKey && !state.capture_keys.includes(idempotencyKey)) {
        state.capture_keys.push(idempotencyKey)
        touch(state)
      }
      return { data: withState(input.data, state) }
    }

    // state === "authorized": capture exactly the authorized amount.
    state.captured_minor = state.amount_minor
    state.state = "captured"
    if (idempotencyKey) {
      state.capture_keys.push(idempotencyKey)
    }
    touch(state)
    return { data: withState(input.data, state) }
  }

  async refundPayment(input: RefundPaymentInput): Promise<RefundPaymentOutput> {
    const state = readState(input.data)
    const amountMinor = toMinorUnits(input.amount, state.currency_code)
    const idempotencyKey = input.context?.idempotency_key

    if (
      idempotencyKey &&
      state.refunds.some((refund) => refund.id === idempotencyKey)
    ) {
      // Duplicate refund request (same refund id): idempotent no-op.
      return { data: withState(input.data, state) }
    }
    if (!Number.isFinite(amountMinor) || amountMinor <= 0) {
      throw new MedusaError(
        MedusaError.Types.INVALID_DATA,
        "Example payment provider: refund amount must be greater than 0."
      )
    }
    if (state.captured_minor <= 0) {
      throw new MedusaError(
        MedusaError.Types.UNEXPECTED_STATE,
        "Example payment provider: cannot refund a payment that was not captured."
      )
    }

    // Integer arithmetic only: refunds can never exceed the captured amount.
    const totalAfter = state.refunded_minor + amountMinor
    if (totalAfter > state.captured_minor) {
      throw new MedusaError(
        MedusaError.Types.UNEXPECTED_STATE,
        "Example payment provider: cannot refund more than the captured amount."
      )
    }

    state.refunds.push({
      id: idempotencyKey ?? `exm_re_${randomUUID()}`,
      amount_minor: amountMinor,
    })
    state.refunded_minor = totalAfter
    if (totalAfter >= state.captured_minor) {
      state.state = "refunded"
    }
    touch(state)
    return { data: withState(input.data, state) }
  }

  async cancelPayment(input: CancelPaymentInput): Promise<CancelPaymentOutput> {
    const state = readState(input.data)

    if (state.state === "canceled") {
      // Duplicate cancel: idempotent no-op.
      return { data: withState(input.data, state) }
    }
    if (state.state === "captured" || state.state === "refunded") {
      throw new MedusaError(
        MedusaError.Types.UNEXPECTED_STATE,
        `Example payment provider: cannot cancel a ${state.state} payment; refund it instead.`
      )
    }

    state.state = "canceled"
    touch(state)
    return { data: withState(input.data, state) }
  }

  async deletePayment(input: DeletePaymentInput): Promise<DeletePaymentOutput> {
    // Medusa deletes sessions before recreating them; nothing to release
    // because this provider holds no external resource.
    return { data: input.data ?? {} }
  }

  async updatePayment(input: UpdatePaymentInput): Promise<UpdatePaymentOutput> {
    const state = readState(input.data)

    if (state.state !== "initiated") {
      // Amount changes after authorization cannot change the authorized
      // amount; the module keeps its own session amount in sync.
      return { data: withState(input.data, state) }
    }
    const amountMinor = toMinorUnits(input.amount, state.currency_code)
    if (!Number.isFinite(amountMinor)) {
      throw new MedusaError(
        MedusaError.Types.INVALID_DATA,
        `Example payment provider: invalid amount for update (${String(
          input.amount
        )}).`
      )
    }
    state.amount_minor = amountMinor
    touch(state)
    return { data: withState(input.data, state) }
  }

  async retrievePayment(
    input: RetrievePaymentInput
  ): Promise<RetrievePaymentOutput> {
    return { data: input.data ?? {} }
  }

  async getPaymentStatus(
    input: GetPaymentStatusInput
  ): Promise<GetPaymentStatusOutput> {
    // The provider-side view is authoritative for status retrieval: this
    // is exactly what reconciliation compares the application state
    // against.
    return { status: statusFor(readState(input.data)) }
  }

  /**
   * Signed webhook handling — the same contract the official providers
   * implement (`ProviderWebhookPayload["payload"]` with parsed data, raw
   * body and headers), in the same order of operations:
   *
   *   1. Verify the signature against the RAW body before anything is
   *      trusted (throws UNAUTHORIZED on any mismatch — the caller maps
   *      that to HTTP 400 and never journals or applies the event).
   *   2. Parse and structurally validate the event (id, type, session_id,
   *      reference). Malformed events throw INVALID_DATA.
   *   3. Resolve the local payment session through the payment module's
   *      session service (provider cradle). Foreign/unknown sessions and
   *      unknown event types return NOT_SUPPORTED with NO state written.
   *   4. Check amount/currency consistency in integer minor units
   *      (UNEXPECTED_STATE on mismatch — rejected before any write).
   *   5. Apply an ADVANCE-ONLY state transition and stamp it onto the
   *      session's `data.example_pay`. Stale/out-of-order events write
   *      nothing.
   *   6. Return the provider-neutral `{ action, data }` the route feeds
   *      into `processPaymentWorkflow`.
   */
  async getWebhookActionAndData(
    payload: ProviderWebhookPayload["payload"]
  ): Promise<WebhookActionResult> {
    // 1. Signature first: nothing below runs on an unverified body.
    const headerValue = payload.headers[EXAMPLE_SIGNATURE_HEADER]
    const signature = Array.isArray(headerValue) ? headerValue[0] : headerValue
    const verification = verifyExampleSignature({
      rawBody: payload.rawData,
      header: typeof signature === "string" ? signature : undefined,
      secret: this.options_.webhookSecret ?? "",
    })
    if (!verification.valid) {
      throw new MedusaError(
        MedusaError.Types.UNAUTHORIZED,
        `Example payment provider: webhook signature rejected (${verification.reason}).`
      )
    }

    // 2. Structural validation of the verified event.
    const event = payload.data as ExampleWebhookEvent | undefined
    if (
      !event ||
      typeof event.id !== "string" ||
      !event.id ||
      typeof event.type !== "string" ||
      !event.type ||
      typeof event.session_id !== "string" ||
      !event.session_id ||
      typeof event.reference !== "string" ||
      !event.reference
    ) {
      throw new MedusaError(
        MedusaError.Types.INVALID_DATA,
        "Example payment provider: webhook event must carry string id, type, " +
          "session_id and reference fields."
      )
    }
    if (
      event.amount !== undefined &&
      (!Number.isInteger(event.amount) || event.amount <= 0)
    ) {
      throw new MedusaError(
        MedusaError.Types.INVALID_DATA,
        "Example payment provider: webhook event amount must be a positive " +
          "integer minor-unit value."
      )
    }

    // 3. Unknown event types are acknowledged without touching anything,
    //    so the delivery does not get retried forever.
    if (!EXAMPLE_WEBHOOK_EVENT_TYPES.has(event.type)) {
      return { action: PaymentActions.NOT_SUPPORTED }
    }

    // 4. Resolve the local session through the payment module's internal
    //    session service (exposed on the provider cradle).
    const sessionService = (this.container as Record<string, unknown>)
      .paymentSessionService as ExampleSessionService | undefined
    if (!sessionService || typeof sessionService.retrieve !== "function") {
      // A missing cradle dependency is a configuration fault, not a bad
      // request: throw a plain error so the route answers 500 (never 400,
      // never an acknowledgment).
      throw new Error(
        "Example payment provider: paymentSessionService is unavailable in the " +
          "provider container; webhooks cannot be processed."
      )
    }
    let session: ExampleWebhookSession
    try {
      session = await sessionService.retrieve(event.session_id, {
        select: ["id", "data", "provider_id", "amount"],
      })
    } catch (error) {
      if (isNotFoundError(error)) {
        // Unknown/expired session: acknowledged, zero state written.
        return { action: PaymentActions.NOT_SUPPORTED }
      }
      throw error
    }

    // Association: this must be a session this provider owns (the
    // container key is `pp_<identifier>[_<id>]`).
    const providerPrefix = `pp_${ExamplePayProvider.identifier}`
    if (
      typeof session.provider_id !== "string" ||
      !(session.provider_id === providerPrefix ||
        session.provider_id.startsWith(`${providerPrefix}_`))
    ) {
      return { action: PaymentActions.NOT_SUPPORTED }
    }
    const sessionData = (session.data ?? {}) as ExamplePayData
    const state = sessionData.example_pay
    if (!state || typeof state !== "object" || typeof state.state !== "string") {
      throw new MedusaError(
        MedusaError.Types.UNEXPECTED_STATE,
        "Example payment provider: payment session is missing the example_pay " +
          "state; it was not created by this provider."
      )
    }
    if (state.id !== event.reference) {
      // A foreign event aimed at a session this provider owns:
      // acknowledged, zero state written.
      return { action: PaymentActions.NOT_SUPPORTED }
    }

    // 5. Amount/currency consistency, integer minor units only.
    if (event.amount !== undefined && event.amount !== state.amount_minor) {
      throw new MedusaError(
        MedusaError.Types.UNEXPECTED_STATE,
        "Example payment provider: webhook event amount does not match the " +
          "payment amount."
      )
    }
    if (
      event.currency_code !== undefined &&
      event.currency_code.toLowerCase() !== state.currency_code
    ) {
      throw new MedusaError(
        MedusaError.Types.UNEXPECTED_STATE,
        "Example payment provider: webhook event currency does not match the " +
          "payment currency."
      )
    }

    // 6. Advance-only transitions. Stale/out-of-order events return
    //    NOT_SUPPORTED and write nothing; valid ones stamp the session.
    const stale = (): WebhookActionResult => ({
      action: PaymentActions.NOT_SUPPORTED,
    })

    let action: PaymentActions
    switch (event.type) {
      case "example.payment.succeeded": {
        if (state.state !== "initiated") {
          return stale()
        }
        // Full success on a pending payment: the provider now views it
        // as authorized; the workflow authorizes, captures and completes
        // the cart from this action.
        state.state = "authorized"
        action = PaymentActions.SUCCESSFUL
        break
      }
      case "example.payment.failed": {
        if (state.state !== "initiated" && state.state !== "authorized") {
          return stale()
        }
        state.state = "error"
        action = PaymentActions.FAILED
        break
      }
      case "example.payment.canceled": {
        if (state.state !== "initiated" && state.state !== "authorized") {
          return stale()
        }
        state.state = "canceled"
        action = PaymentActions.CANCELED
        break
      }
      default:
        return stale()
    }

    touch(state)
    await sessionService.update({
      id: session.id,
      data: withState(session.data ?? {}, state),
    })
    return {
      action,
      // Main units, straight from the session (same contract as the
      // simulator): processPaymentWorkflow captures `data.amount`, so it
      // must equal the authorized amount.
      data: { session_id: event.session_id, amount: session.amount },
    }
  }

  async retrieveAccountHolder(
    input: RetrieveAccountHolderInput
  ): Promise<RetrieveAccountHolderOutput> {
    return { id: input.id }
  }

  async createAccountHolder(
    input: CreateAccountHolderInput
  ): Promise<CreateAccountHolderOutput> {
    return { id: input.context.customer.id }
  }

  async deleteAccountHolder(
    input: DeleteAccountHolderInput
  ): Promise<DeleteAccountHolderOutput> {
    return { data: {} }
  }
}

export default ExamplePayProvider
