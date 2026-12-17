// Shared, environment-neutral constants for the store listing.
// Deliberately NOT a "use client" module: server components (the store page)
// import from here too - values exported from a client module are client
// references on the server and evaluate to undefined there (G10 found this
// the hard way: hitsPerPage silently vanished from the SSR search request).
export const PRODUCT_LIMIT = 12
