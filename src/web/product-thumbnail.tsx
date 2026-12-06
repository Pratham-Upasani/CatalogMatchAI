import { Package } from 'lucide-react';
import { useState } from 'react';

export function ProductThumbnail({ imageUrl }: { imageUrl?: string | null }) {
  const [unavailable, setUnavailable] = useState<string>();
  return (
    <span className="product-thumbnail">
      {imageUrl && imageUrl !== unavailable ? (
        <img
          src={imageUrl}
          alt=""
          width={56}
          height={56}
          loading="lazy"
          decoding="async"
          onError={() => setUnavailable(imageUrl)}
        />
      ) : (
        <Package size={19} strokeWidth={1.5} aria-hidden="true" />
      )}
    </span>
  );
}
