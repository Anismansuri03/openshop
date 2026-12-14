import React from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it, vi } from "vitest"

// The button pulls in Next.js navigation, Stripe React and the server
// cart actions; none of them are under test here, so they are stubbed.
vi.mock("next/navigation", () => ({
  useParams: () => ({ countryCode: "de" }),
}))
vi.mock("@stripe/react-stripe-js", () => ({
  useStripe: () => null,
  useElements: () => null,
}))
vi.mock("@lib/data/cart", () => ({
  placeOrder: vi.fn(async () => undefined),
}))

import PaymentButton from "./index"

/**
 * G16 boundary gap G-1 regression tests:
 *
 *  - a SELECTED provider the storefront has no specialized button for
 *    (e.g. a third-party provider added through the extension seam)
 *    must reach the generic place-order path instead of dead-ending on
 *    a disabled "Select a payment method";
 *  - with NO provider selected the disabled prompt must remain;
 *  - the existing stripe-like and test-provider branches are unchanged.
 */

type Cart = Parameters<typeof PaymentButton>[0]["cart"]

function makeCart(options: {
  providerId?: string
  incomplete?: boolean
}): Cart {
  const base: Record<string, unknown> = {
    email: "buyer@example.com",
    shipping_methods: [{ id: "sm_1" }],
  }
  if (!options.incomplete) {
    const address = {
      first_name: "Ada",
      last_name: "Lovelace",
      address_1: "Teststrasse 5",
      postal_code: "10115",
      city: "Berlin",
      country_code: "de",
    }
    base.shipping_address = address
    base.billing_address = address
  }
  if (options.providerId) {
    base.payment_collection = {
      payment_sessions: [{ provider_id: options.providerId }],
    }
  }
  return base as unknown as Cart
}

function render(options: {
  providerId?: string
  incomplete?: boolean
}): string {
  return renderToStaticMarkup(
    React.createElement(PaymentButton, {
      cart: makeCart(options),
      "data-testid": "pay-button",
    })
  )
}

describe("PaymentButton provider branches (G16)", () => {
  it("places an order through the generic path for an unknown selected provider", () => {
    const html = render({ providerId: "pp_unknown-provider_default" })
    expect(html).toContain("Place order")
    expect(html).not.toContain("Select a payment method")
    // Ready cart, not loading: the generic button must be clickable.
    // (Tailwind class names contain the substring "disabled"; the
    // rendered attribute is what matters.)
    expect(html).not.toContain('disabled=""')
  })

  it("keeps the disabled prompt when no provider is selected yet", () => {
    const html = render({})
    expect(html).toContain("Select a payment method")
    expect(html).toContain('disabled=""')
  })

  it("still uses the place-order path for the payment simulator", () => {
    const html = render({ providerId: "pp_sim-payment_default" })
    expect(html).toContain("Place order")
    expect(html).not.toContain("Select a payment method")
  })

  it("still uses the place-order path for the development provider", () => {
    const html = render({ providerId: "pp_dev-payment_default" })
    expect(html).toContain("Place order")
    expect(html).not.toContain("Select a payment method")
  })

  it("disables the generic place-order button while the cart is not ready", () => {
    const html = render({
      providerId: "pp_unknown-provider_default",
      incomplete: true,
    })
    expect(html).toContain("Place order")
    expect(html).toContain('disabled=""')
  })
})
