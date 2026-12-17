"use client"

import type { InitialResults, SearchClient } from "instantsearch.js"
import { history } from "instantsearch.js/es/lib/routers"
import { Configure, InstantSearch, InstantSearchSSRProvider } from "react-instantsearch"

import { PRODUCT_INDEX_NAME, searchClient } from "@lib/search-client"
import { PRODUCT_LIMIT } from "@modules/store/constants"
import StoreHits from "@modules/store/components/store-hits"
import StoreRefinements from "@modules/store/components/store-refinements"
import StoreSearchBox from "@modules/store/components/store-search-box"

// G10 (perf): with initialResults the InstantSearch instance now starts
// during SSR, and the default `routing` history router reads window.location
// on start - which throws on the server ("You need to provide `getLocation`
// to the `history` router..."). A neutral location is handed out until
// hydration; from then on the browser's real location is used, so URL state
// (filters in the query string, back button) behaves exactly as before.
const getLocation = (): Location =>
  typeof window !== "undefined"
    ? window.location
    : ({ pathname: "/store", search: "", hash: "" } as Location)

type StoreTemplateProps = {
  currencyCode: string
  /**
   * G10 (perf): server-fetched first page of hits (instantsearch.js
   * `initialResults`). With it, the grid, refinements and product images are
   * part of the initial HTML and the first search request is skipped -
   * without it the page painted an empty shell and everything arrived after
   * hydration (the measured >1.0 CLS and 10 s LCP on /store).
   * Undefined falls back to the previous client-side fetch.
   */
  initialResults?: InitialResults
}

const StoreTemplate = ({ currencyCode, initialResults }: StoreTemplateProps) => {
  return (
    <div
      className="py-8 small:py-12 content-container"
      data-testid="category-container"
    >
      <div className="mb-10 border-b border-mist pb-8">
        <h1
          className="font-display text-display-lg text-ink"
          data-testid="store-page-title"
        >
          All products
        </h1>
      </div>

      <div className="flex flex-col small:flex-row small:items-start">
        {/* initialResults reaches the InstantSearch instance through the SSR
            context (useInstantSearchApi reads serverState.initialResults) -
            the component itself does not take the prop. */}
        <InstantSearchSSRProvider initialResults={initialResults}>
          <InstantSearch
            indexName={PRODUCT_INDEX_NAME}
            searchClient={searchClient as unknown as SearchClient}
            routing={{ router: history({ getLocation }) }}
            future={{ preserveSharedStateOnUnmount: true }}
          >
            <Configure hitsPerPage={PRODUCT_LIMIT} />
            <StoreRefinements currencyCode={currencyCode} />
            <div className="w-full min-w-0">
              <StoreSearchBox />
              <StoreHits
                hitsPerPage={PRODUCT_LIMIT}
                currencyCode={currencyCode}
              />
            </div>
          </InstantSearch>
        </InstantSearchSSRProvider>
      </div>
    </div>
  )
}

export default StoreTemplate
