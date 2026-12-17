import { retrieveCart } from "@lib/data/cart"
import { retrieveCustomer } from "@lib/data/customer"
import CartTemplate from "@modules/cart/templates"
import { Metadata } from "next"
import { notFound } from "next/navigation"

export const metadata: Metadata = {
  title: "Cart",
  description: "View your cart",
}

export default async function Cart() {
  // G10 (perf): these two awaits were sequential; running them together
  // shortens the time-to-first-byte of the streamed page content, so the
  // footer (which streams once its own data resolves) is far less likely to
  // paint before the cart body and then get pushed down (measured CLS 0.37).
  const [cart, customer] = await Promise.all([
    retrieveCart().catch((error) => {
      console.error(error)
      return notFound()
    }),
    retrieveCustomer(),
  ])

  return <CartTemplate cart={cart} customer={customer} />
}
