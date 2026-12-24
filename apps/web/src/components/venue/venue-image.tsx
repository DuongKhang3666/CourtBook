'use client';

import { cn } from 'cn';
import Image from 'next/image';
import { useState } from 'react';
import { toImageUrl } from '@/lib/venues/image-url';
import { CourtPlaceholder } from './court-placeholder';

/**
 * A venue photo in a fixed 3:2 box, so nothing moves when it arrives.
 *
 * Owners can link a photo from any website. Those are loaded by the visitor's browser directly
 * (`unoptimized`): letting our server fetch and resize any address would turn it into an open
 * proxy. Only the app's own files go through the image optimizer.
 */
export function VenueImage({
  src,
  alt,
  sizes,
  eager = false,
  className,
}: {
  src: string | null | undefined;
  /** Empty when the name of the venue is written right next to the photo */
  alt: string;
  sizes: string;
  /** For the photo that is visible on arrival (the largest contentful paint) */
  eager?: boolean;
  className?: string;
}) {
  const url = toImageUrl(src);
  // Remembers which address failed, so another `src` gets its own chance
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const isExternal = url !== null && !url.startsWith('/');

  return (
    <div className={cn('relative aspect-3/2 overflow-hidden bg-court-cover', className)}>
      {url === null || url === failedUrl ? (
        <CourtPlaceholder label={alt || undefined} />
      ) : (
        <Image
          src={url}
          alt={alt}
          fill
          sizes={sizes}
          unoptimized={isExternal}
          referrerPolicy={isExternal ? 'no-referrer' : undefined}
          loading={eager ? 'eager' : 'lazy'}
          fetchPriority={eager ? 'high' : undefined}
          onError={() => setFailedUrl(url)}
          className="object-cover"
        />
      )}
    </div>
  );
}
