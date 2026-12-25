import Link from 'next/link';
import { Suspense } from 'react';
import { Skeleton } from '@/components/ui/skeleton';
import { HeaderNav } from './header-nav';

export function SiteHeader() {
  return (
    <header className="border-b border-court-cover bg-line">
      {/* Lets keyboard users jump over the header. Visible only when focused. */}
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:absolute focus:top-2 focus:left-2 focus:z-10 focus:rounded-lg focus:bg-line focus:px-4 focus:py-3"
      >
        Đến nội dung chính
      </a>
      {/* One row at every width: what does not fit is shortened by the menu itself */}
      <div className="mx-auto flex min-h-16 max-w-content items-center justify-between gap-x-2 px-4 py-2">
        <Link href="/" className="type-section-title inline-flex min-h-11 items-center">
          CourtBook
        </Link>
        <nav aria-label="Chính" className="flex min-w-0 items-center justify-end gap-1 sm:gap-2">
          {/* useSearchParams needs a Suspense boundary on prerendered pages */}
          <Suspense fallback={<Skeleton className="h-11 w-40" />}>
            <HeaderNav />
          </Suspense>
        </nav>
      </div>
    </header>
  );
}
