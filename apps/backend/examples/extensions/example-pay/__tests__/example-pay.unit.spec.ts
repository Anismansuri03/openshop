import { PaymentSessionStatus } from "@medusajs/framework/utils"
import type { ContractableProvider } from "../../../../src/modules/payment-contract/contract"
import { runPaymentProviderContract } from "../../../../src/modules/payment-contract/contract"
import { ExamplePayProvider } from "../services/example-pay"
import {
  EXAMPLE_SIGNATURE_HEADER,
  signExamplePayload,
  verifyExampleSignature,
} from "../webhook-signature"
import { buildExampleEvent } from "../webhook-fixtures"

/**
 * Reference provider conformance (G16).
 *
 * Credential-free and offline: the full provider-neutral contract runs
 * against example-pay with both optional capabilities explicitly
 * declared supported, and the provider's own webhook scheme is exercised
 * against an in-memory session service (no database).
 *
 * The deliberate shape of the declarations is part of the proof: this
 * provider implements decline handling and signed webhooks, so it must
 * declare both supported WITH the data to exercise them — the harness
 * rejects a silent skip in either direction.
 */

const SECRET = "example-pay-unit-webhook-secret-0123456789"

const FULL_CONTRACT_CHECKS = [
  "identifier",
  "initiate-integer-minor-units",
  "authorize-success",
  "authorize-idempotent",
  "payment-status-reflects-authorization",
  "capture-no-double-count",
  "payment-status-reflects-capture",
  "refund-over-capture-rejected",
  "refund-nonpositive-rejected",
  "cancel-after-capture-rejected",
  "capture-before-authorize-rejected",
  "decline-stays-failed",
  "webhook-rejects-unverifiable-payload",
]

function makeProvider(
  cradle: Record<string, unknown> = {}
): ExamplePayProvider {
  return new ExamplePayProvider(cradle, { webhookSecret: SECRET })
}

describe("example-pay runs the full provider-neutral contract", () => {
  it("passes every check with both capabilities declared supported", async () => {
    const provider = makeProvider()
    const result = await runPaymentProviderContract({
      name: "example-pay",
      provider: provider as unknown as ContractableProvider,
      amountMain: 10.5,
      currencyCode: "usd",
      expectedAmountMinor: 1050,
      initiateData: {},
      declineData: { decline: true },
      expectedAuthorizeStatus: PaymentSessionStatus.AUTHORIZED,
      capabilities: {
        decline: { supported: true },
        signedWebhooks: { supported: true },
      },
      getAmountMinor: (data) =>
        Number(
          (data as { example_pay?: { amount_minor?: unknown } } | undefined)
            ?.example_pay?.amount_minor
        ),
    })
    expect(result.checks).toEqual(FULL_CONTRACT_CHECKS)
    expect(result.declarations).toEqual([
      { capability: "decline", supported: true },
      { capability: "signedWebhooks", supported: true },
    ])
  })
})

describe("example-pay webhook signature scheme", () => {
  it("verifies a correctly signed payload", () => {
    const raw = JSON.stringify({ hello: "world" })
    const header = signExamplePayload(raw, SECRET)
    expect(
      verifyExampleSignature({ rawBody: raw, header, secret: SECRET })
    ).toEqual({ valid: true })
  })

  it("rejects a signature made with a different secret", () => {
    const raw = JSON.stringify({ hello: "world" })
    const header = signExamplePayload(raw, "not-the-secret")
    expect(
      verifyExampleSignature({ rawBody: raw, header, secret: SECRET })
    ).toEqual({ valid: false, reason: "signature mismatch" })
  })

  it("rejects a missing header", () => {
    expect(
      verifyExampleSignature({
        rawBody: "{}",
        header: undefined,
        secret: SECRET,
      })
    ).toEqual({ valid: false, reason: "missing signature header" })
  })

  it("rejects a malformed digest", () => {
    expect(
      verifyExampleSignature({
        rawBody: "{}",
        header: "deadbeef",
        secret: SECRET,
      })
    ).toEqual({
      valid: false,
      reason: "signature is not a 64-char hex digest",
    })
  })

  it("rejects a tampered body", () => {
    const raw = JSON.stringify({ amount: 1050 })
    const header = signExamplePayload(raw, SECRET)
    const tampered = JSON.stringify({ amount: 999999 })
    expect(
      verifyExampleSignature({ rawBody: tampered, header, secret: SECRET })
    ).toEqual({ valid: false, reason: "signature mismatch" })
  })
})

describe("example-pay validateOptions", () => {
  const savedNodeEnv = process.env.NODE_ENV
  const savedAck = process.env.ENABLE_EXAMPLE_PAY_PROVIDER

  afterEach(() => {
    if (savedNodeEnv === undefined) {
      delete process.env.NODE_ENV
    } else {
      process.env.NODE_ENV = savedNodeEnv
    }
    if (savedAck === undefined) {
      delete process.env.ENABLE_EXAMPLE_PAY_PROVIDER
    } else {
      process.env.ENABLE_EXAMPLE_PAY_PROVIDER = savedAck
    }
  })

  it("accepts absent options outside production", () => {
    expect(() => ExamplePayProvider.validateOptions()).not.toThrow()
    expect(() =>
      ExamplePayProvider.validateOptions({ webhookSecret: SECRET })
    ).not.toThrow()
  })

  it("rejects an empty webhook secret when one is provided", () => {
    expect(() =>
      ExamplePayProvider.validateOptions({ webhookSecret: "" })
    ).toThrow(/webhookSecret must be a non-empty string/)
  })

  it("refuses production without the explicit acknowledgment", () => {
    process.env.NODE_ENV = "production"
    delete process.env.ENABLE_EXAMPLE_PAY_PROVIDER
    expect(() =>
      ExamplePayProvider.validateOptions({ webhookSecret: SECRET })
    ).toThrow(/ENABLE_EXAMPLE_PAY_PROVIDER=true/)
  })

  it("requires a non-empty secret in production even when acknowledged", () => {
    process.env.NODE_ENV = "production"
    process.env.ENABLE_EXAMPLE_PAY_PROVIDER = "true"
    expect(() =>
      ExamplePayProvider.validateOptions({ webhookSecret: "" })
    ).toThrow(/webhookSecret must be a non-empty string/)
  })
})

/**
 * Webhook handling against an in-memory session service — the same
 * cradle slice the payment module exposes, faked locally so the suite
 * stays credential-free and database-free.
 */
describe("example-pay webhook handling", () => {
  type FakeSession = {
    id: string
    data: Record<string, unknown>
    provider_id: string
    /** Session amount in Medusa MAIN units (the capture figure). */
    amount: number
  }

  function makeCradle(session: FakeSession) {
    const updates: Array<{ id: string; data: Record<string, unknown> }> = []
    const cradle = {
      paymentSessionService: {
        retrieve: async (id: string): Promise<FakeSession> => {
          if (id !== session.id) {
            const error = new Error(
              `payment session ${id} not found`
            ) as Error & { type: string }
            error.type = "not_found"
            throw error
          }
          return session
        },
        update: async (input: {
          id: string
          data: Record<string, unknown>
        }): Promise<void> => {
          updates.push(input)
          session.data = input.data
        },
      },
    }
    return { cradle, updates }
  }

  async function initiateSession(provider: ExamplePayProvider) {
    const result = await provider.initiatePayment({
      amount: 10.5,
      currency_code: "usd",
      data: {},
      context: { idempotency_key: "exm_unit_init" },
    })
    return result.data as Record<string, unknown>
  }

  function deliver(
    provider: ExamplePayProvider,
    event: Record<string, unknown>,
    options: { secret?: string; overrideBody?: string } = {}
  ) {
    const raw = options.overrideBody ?? JSON.stringify(event)
    const header = signExamplePayload(raw, options.secret ?? SECRET)
    return provider.getWebhookActionAndData({
      data: event,
      rawData: raw,
      headers: { [EXAMPLE_SIGNATURE_HEADER]: header },
    })
  }

  it("applies a signed succeeded event and stamps the session", async () => {
    const session: FakeSession = {
      id: "sess_unit_1",
      data: {},
      provider_id: "pp_example-pay_default",
      amount: 10.5,
    }
    const { cradle, updates } = makeCradle(session)
    const provider = makeProvider(cradle)
    const data = await initiateSession(provider)
    session.data = data
    const state = (data as { example_pay: { id: string; amount_minor: number } })
      .example_pay

    const event = buildExampleEvent({
      type: "example.payment.succeeded",
      sessionId: session.id,
      reference: state.id,
      amountMinor: state.amount_minor,
      currencyCode: "usd",
    })
    const result = await deliver(provider, event)

    expect(result.action).toBe("captured")
    // data.amount must be the session amount in MAIN units — the exact
    // figure processPaymentWorkflow captures (minor units here would
    // make the capture exceed the authorization; caught by the G16
    // evidence run).
    expect(result.data).toMatchObject({
      session_id: session.id,
      amount: 10.5,
    })
    expect(updates).toHaveLength(1)
    const stamped = (
      updates[0].data as { example_pay: { state: string } }
    ).example_pay
    expect(stamped.state).toBe("authorized")
  })

  it("rejects a delivery signed with the wrong secret before any write", async () => {
    const session: FakeSession = {
      id: "sess_unit_2",
      data: {},
      provider_id: "pp_example-pay_default",
      amount: 10.5,
    }
    const { cradle, updates } = makeCradle(session)
    const provider = makeProvider(cradle)
    session.data = await initiateSession(provider)
    const state = (
      session.data as { example_pay: { id: string; amount_minor: number } }
    ).example_pay

    const event = buildExampleEvent({
      type: "example.payment.succeeded",
      sessionId: session.id,
      reference: state.id,
      amountMinor: state.amount_minor,
      currencyCode: "usd",
    })
    await expect(
      deliver(provider, event, { secret: "wrong-secret" })
    ).rejects.toThrow(/signature rejected/)
    expect(updates).toHaveLength(0)
  })

  it("rejects a signed amount mismatch before any write", async () => {
    const session: FakeSession = {
      id: "sess_unit_3",
      data: {},
      provider_id: "pp_example-pay_default",
      amount: 10.5,
    }
    const { cradle, updates } = makeCradle(session)
    const provider = makeProvider(cradle)
    session.data = await initiateSession(provider)
    const state = (
      session.data as { example_pay: { id: string; amount_minor: number } }
    ).example_pay

    const event = buildExampleEvent({
      type: "example.payment.succeeded",
      sessionId: session.id,
      reference: state.id,
      amountMinor: state.amount_minor + 100,
      currencyCode: "usd",
    })
    await expect(deliver(provider, event)).rejects.toThrow(
      /amount does not match/
    )
    expect(updates).toHaveLength(0)
  })

  it("acknowledges an unknown session with zero writes", async () => {
    const session: FakeSession = {
      id: "sess_unit_4",
      data: {},
      provider_id: "pp_example-pay_default",
      amount: 10.5,
    }
    const { cradle, updates } = makeCradle(session)
    const provider = makeProvider(cradle)
    session.data = await initiateSession(provider)

    const event = buildExampleEvent({
      type: "example.payment.succeeded",
      sessionId: "sess_does_not_exist",
      reference: "exm_ghost",
      amountMinor: 1050,
      currencyCode: "usd",
    })
    const result = await deliver(provider, event)
    expect(result.action).toBe("not_supported")
    expect(updates).toHaveLength(0)
  })

  it("acknowledges a stale out-of-order event with zero writes", async () => {
    const session: FakeSession = {
      id: "sess_unit_5",
      data: {},
      provider_id: "pp_example-pay_default",
      amount: 10.5,
    }
    const { cradle, updates } = makeCradle(session)
    const provider = makeProvider(cradle)
    session.data = await initiateSession(provider)
    const state = (
      session.data as { example_pay: { id: string; amount_minor: number } }
    ).example_pay

    const event = buildExampleEvent({
      type: "example.payment.succeeded",
      sessionId: session.id,
      reference: state.id,
      amountMinor: state.amount_minor,
      currencyCode: "usd",
    })
    const first = await deliver(provider, event)
    expect(first.action).toBe("captured")
    expect(updates).toHaveLength(1)

    const second = await deliver(provider, event)
    expect(second.action).toBe("not_supported")
    expect(updates).toHaveLength(1)
  })
})
