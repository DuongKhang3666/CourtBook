import { ChevronLeft, ChevronRight } from 'lucide-react';
import Link from 'next/link';
import { buttonVariants } from '@/components/ui/button';

/** Previous and next page as links, so they work like any other link (new tab, Back). */
export function Pagination({
  page,
  pageCount,
  hrefFor,
}: {
  page: number;
  pageCount: number;
  hrefFor: (page: number) => string;
}) {
  if (pageCount <= 1) return null;
  const link = buttonVariants({ variant: 'outline' });

  return (
    <nav
      aria-label="Phân trang"
      className="flex items-center justify-between gap-2 sm:justify-center"
    >
      {page > 1 ? (
        <Link href={hrefFor(page - 1)} className={link}>
          <ChevronLeft aria-hidden="true" strokeWidth={1.75} />
          Trước
        </Link>
      ) : (
        <span className="w-24" />
      )}
      <p className="type-caption px-2 tabular-nums">
        Trang {page} / {pageCount}
      </p>
      {page < pageCount ? (
        <Link href={hrefFor(page + 1)} className={link}>
          Sau
          <ChevronRight aria-hidden="true" strokeWidth={1.75} />
        </Link>
      ) : (
        <span className="w-24" />
      )}
    </nav>
  );
}
