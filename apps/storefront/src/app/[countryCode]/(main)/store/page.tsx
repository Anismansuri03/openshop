import { Metadata } from "next"
import { notFound } from "next/navigation"
import type { InitialResults } from "instantsearch.js"

import { getRegion } from "@lib/data/regions"
import {
  PRODUCT_INDEX_NAME,
  indexedCurrency,
  searchClient,
} from "@lib/search-client"
import StoreTemplate from "@modules/store/templates"
import { PRODUCT_LIMIT } from "@modules/store/constants"

export const metadata: Metadata = {
  title: "Store",
  description: "Explore all of our products.",
}

/**
 * G10 (perf): fetch the store's first page of hits on the server and hand it
 * to InstantSearch as `initialResults`.
 *
 * The listing used to render an empty shell and fetch after hydration, which
 * is what the Lighthouse runs measured as CLS 1.03-1.23 (grid and footer
 * jumping when results arrived) and a 10 s LCP (product images not in the
 * initial document). With initial results the grid, refinements and images
 * ship in the first HTML response and instantsearch.js skips its initial
 * search request.
 *
 * The facet list mirrors what the refinement widgets request (option groups,
 * category/labels, on-sale toggle, price stats) so they hydrate too. Any
 * failure degrades to the previous client-side fetch - the page never fails
 * because of this optimization.
 */
async function getInitialResults(
  currencyCode: string
): Promise<InitialResults | undefined> {
  const currency = indexedCurrency(currencyCode)
  const facets = [
    "option_values",
    "category",
    "labels",
    `on_sale_${currency}`,
    `min_price_${currency}`,
  ]
  const state = {
    query: "",
    hitsPerPage: PRODUCT_LIMIT,
    facets,
    maxValuesPerFacet: 200,
  }

  try {
    const { results } = await searchClient.search([
      { indexName: PRODUCT_INDEX_NAME, params: state },
    ])
    console.log(
      `[store-ssr] initialResults ok: ${results.length} raw result(s), hits=${results[0]?.nbHits ?? "?"}`
    )
    return { [PRODUCT_INDEX_NAME]: { state, results } }
  } catch (e) {
    console.error(
      `[store-ssr] initialResults failed, falling back to client fetch: ${
        e instanceof Error ? e.message : String(e)
      }`
    )
    return undefined
  }
}

export default async function StorePage(props: {
  params: Promise<{ countryCode: string }>
}) {
  const { countryCode } = await props.params
  const region = await getRegion(countryCode)

  if (!region) {
    notFound()
  }

  const initialResults = await getInitialResults(region.currency_code)

  return (
    <StoreTemplate
      currencyCode={region.currency_code}
      initialResults={initialResults}
    />
  )
}
