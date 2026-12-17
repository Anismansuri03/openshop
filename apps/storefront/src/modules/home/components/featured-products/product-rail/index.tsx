import { listProducts } from "@lib/data/products"
import { HttpTypes } from "@medusajs/types"

import InteractiveLink from "@modules/common/components/interactive-link"
import ProductPreview from "@modules/products/components/product-preview"

export default async function ProductRail({
  collection,
  region,
  eager,
}: {
  collection: HttpTypes.StoreCollection
  region: HttpTypes.StoreRegion
  // G10 (perf): the first rail's first images sit in the first viewport on
  // tablet/desktop, so they are the LCP candidates - load them eagerly.
  eager?: boolean
}) {
  const {
    response: { products: pricedProducts },
  } = await listProducts({
    regionId: region.id,
    queryParams: {
      collection_id: collection.id,
      fields: "*variants.calculated_price",
    },
  })

  if (!pricedProducts) {
    return null
  }

  return (
    <div className="content-container py-12 small:py-20">
      <div className="mb-10 flex items-baseline justify-between border-b border-mist pb-5">
        <h2 className="font-display text-display-md text-ink">
          {collection.title}
        </h2>
        <InteractiveLink href={`/collections/${collection.handle}`}>
          View all
        </InteractiveLink>
      </div>
      <ul className="grid grid-cols-2 small:grid-cols-3 gap-x-6 gap-y-14 small:gap-y-20">
        {pricedProducts &&
          pricedProducts.map((product, index) => (
            <li key={product.id}>
              <ProductPreview
                product={product}
                region={region}
                isFeatured
                priority={Boolean(eager) && index < 2}
              />
            </li>
          ))}
      </ul>
    </div>
  )
}
