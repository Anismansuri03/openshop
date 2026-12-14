import React from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"

import PaymentDetails from "./index"

/**
 * G16 boundary gap G-2 regression tests: the order page must render for
 * orders paid through providers the storefront display map does not
 * know (e.g. a third-party provider added through the extension seam
 * before its paymentInfoMap entry ships), degrading to the raw provider
 * id instead of crashing — and must still show mapped titles for the
 * providers it does know.
 */

type Order = Parameters<typeof PaymentDetails>[0]["order"]

function makeOrder(options: {
  providerId?: string
  noCollections?: boolean
}): Order {
  const collections = options.noCollections
    ? []
    : options.providerId
      ? [
          {
            payments: [
              {
                provider_id: options.providerId,
                amount: 10.5,
                created_at: "2026-01-01T00:00:00.000Z",
                data: {},
              },
            ],
          },
        ]
      : []
  return {
    currency_code: "eur",
    payment_collections: collections,
  } as unknown as Order
}

function render(options: {
  providerId?: string
  noCollections?: boolean
}): string {
  return renderToStaticMarkup(
    React.createElement(PaymentDetails, { order: makeOrder(options) })
  )
}

describe("PaymentDetails unknown-provider rendering (G16)", () => {
  it("shows the mapped title for a known provider", () => {
    const html = render({ providerId: "pp_sim-payment_default" })
    expect(html).toContain("Simulated Payment (test only)")
    expect(html).toContain("payment-amount")
  })

  it("degrades to the raw provider id when the display map has no entry", () => {
    const html = render({ providerId: "pp_unknown-provider_default" })
    expect(html).toContain("pp_unknown-provider_default")
    expect(html).toContain("Payment method")
    expect(html).toContain("payment-amount")
  })

  it("renders without crashing when the order has no payment collections", () => {
    const html = render({ noCollections: true })
    expect(html).toContain("Payment")
    expect(html).not.toContain("Payment method")
  })
})
