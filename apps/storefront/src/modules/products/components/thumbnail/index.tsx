import { Container, clx } from "@modules/common/components/ui"
import Image from "next/image"
import React from "react"

import PlaceholderImage from "@modules/common/icons/placeholder-image"

type ThumbnailProps = {
  thumbnail?: string | null
  images?: { url?: string }[] | null
  size?: "small" | "medium" | "large" | "full" | "square"
  isFeatured?: boolean
  className?: string
  "data-testid"?: string
  // G10 (perf): first-viewport thumbnails opt into eager loading +
  // fetchpriority=high so they can become the LCP element without waiting
  // for lazy-load discovery (Lighthouse lcp-discovery). Measured trade-off:
  // this starts the images at ~80ms (head preload), which delays the web
  // fonts under Lighthouse's simulated throttling; a variant with plain
  // `loading="eager"` and no preload scored worse on home (53-63 vs 60-77),
  // so priority is kept.
  priority?: boolean
}

const Thumbnail: React.FC<ThumbnailProps> = ({
  thumbnail,
  images,
  size = "small",
  isFeatured,
  className,
  "data-testid": dataTestid,
  priority,
}) => {
  const initialImage = thumbnail || images?.[0]?.url

  return (
    <Container
      className={clx(
        "relative w-full overflow-hidden p-0 bg-surface rounded-none",
        className,
        {
          "aspect-[11/14]": isFeatured,
          "aspect-[9/16]": !isFeatured && size !== "square",
          "aspect-[1/1]": size === "square",
          "w-[180px]": size === "small",
          "w-[290px]": size === "medium",
          "w-[440px]": size === "large",
          "w-full": size === "full",
        }
      )}
      data-testid={dataTestid}
    >
      <ImageOrPlaceholder image={initialImage} size={size} priority={priority} />
    </Container>
  )
}

const ImageOrPlaceholder = ({
  image,
  size,
  priority,
}: Pick<ThumbnailProps, "size" | "priority"> & { image?: string }) => {
  return image ? (
    <Image
      src={image}
      alt="Thumbnail"
      priority={priority}
      className="absolute inset-0 object-cover object-center motion-safe:transition-transform motion-safe:duration-slow motion-safe:ease-lux-out motion-safe:group-hover:scale-[1.03]"
      draggable={false}
      quality={50}
      sizes="(max-width: 576px) 280px, (max-width: 768px) 360px, (max-width: 992px) 480px, 800px"
      fill
    />
  ) : (
    <div className="w-full h-full absolute inset-0 flex items-center justify-center">
      <PlaceholderImage size={size === "small" ? 16 : 24} className="text-subtle" />
    </div>
  )
}

export default Thumbnail
