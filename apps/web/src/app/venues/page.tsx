import type { Metadata } from 'next';
import Link from 'next/link';
import { Suspense } from 'react';
import { EmptyState } from '@/components/empty-state';
import { Pagination } from '@/components/pagination';
import { ServerErrorState } from '@/components/server-error-state';
import { buttonVariants } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { DistrictField } from '@/components/venue/district-field';
import { SearchForm } from '@/components/venue/search-form';
import { VenueGrid, VenueGridSkeleton } from '@/components/venue/venue-grid';
import { WakingNotice } from '@/components/waking-notice';
import { formatDateFromToday, todayInVietnam } from '@/lib/format';
import type { SearchParams } from '@/lib/search-params';
import {
  hasFilters,
  parseVenueFilters,
  sharedDistrictNote,
  venuesHref,
  venuesTitle,
  type VenueFilters,
} from '@/lib/venues/filters';
import { getVenues, load } from '@/lib/venues/server-api';

const PAGE_SIZE = 12;

// The function may wait for a sleeping API (lib/venues/server-api.ts) and then render
export const maxDuration = 90;

type Props = { searchParams: Promise<SearchParams> };

export async function generateMetadata({ searchParams }: Props): Promise<Metadata> {
  const { filters } = parseVenueFilters(await searchParams, todayInVietnam());
  const title = venuesTitle(filters);
  return {
    title: filters.page > 1 ? `${title}, trang ${filters.page}` : title,
    description: `${title}: xem giá mỗi giờ và giờ còn trống của từng cơ sở trên CourtBook.`,
  };
}

export default async function VenuesPage({ searchParams }: Props) {
  const params = await searchParams;
  const today = todayInVietnam();
  const { filters, dateIgnored } = parseVenueFilters(params, today);
  // A new key per search, so that the list shows its skeleton again
  const key = venuesHref(filters);

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-col gap-3">
        <h1 className="type-page-title wrap-anywhere">{venuesTitle(filters)}</h1>
        <SearchForm
          withName
          today={today}
          filters={filters}
          districtId="search-district"
          districtField={<DistrictField id="search-district" selected={filters.district} />}
        />
        {dateIgnored && (
          <p role="status">Ngày trong đường dẫn không còn đặt được nên đã được bỏ qua.</p>
        )}
      </div>
      <Suspense
        key={key}
        fallback={
          <div className="flex flex-col gap-3">
            <WakingNotice />
            <Skeleton className="h-11 w-48" />
            <VenueGridSkeleton />
          </div>
        }
      >
        <Results filters={filters} today={today} />
      </Suspense>
    </div>
  );
}

async function Results({ filters, today }: { filters: VenueFilters; today: string }) {
  const result = await load(getVenues({ ...filters, limit: PAGE_SIZE }));
  if (!result.data) return <ServerErrorState message={result.error} />;

  const { items, total } = result.data;
  const { date, page } = filters;
  const districtNote = sharedDistrictNote(filters.district, items);

  return (
    <section aria-labelledby="results" className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-x-4">
        <h2 id="results" className="type-section-title py-2">
          {total} cơ sở{date && ` còn giờ trống ${formatDateFromToday(date, today)}`}
        </h2>
        {/* With no result, the button in the empty state does this */}
        {hasFilters(filters) && total > 0 && (
          <Link href="/venues" className={buttonVariants({ variant: 'link', className: 'px-0' })}>
            Xóa bộ lọc
          </Link>
        )}
      </div>
      {!date && total > 0 && (
        <p className="type-caption text-muted-foreground">
          Chọn ngày ở trên để xem giờ còn trống của từng cơ sở.
        </p>
      )}
      {districtNote && <p className="type-caption wrap-anywhere">{districtNote}</p>}
      {total === 0 ? (
        <NoResults filters={filters} />
      ) : items.length === 0 ? (
        <EmptyState
          action={
            <Link href={venuesHref({ ...filters, page: 1 })} className={buttonVariants()}>
              Về trang đầu
            </Link>
          }
        >
          Danh sách không dài đến trang {page}.
        </EmptyState>
      ) : (
        <VenueGrid venues={items} date={date} />
      )}
      {items.length > 0 && (
        <Pagination
          page={page}
          pageCount={Math.ceil(total / PAGE_SIZE)}
          hrefFor={(target) => venuesHref({ ...filters, page: target })}
        />
      )}
    </section>
  );
}

function NoResults({ filters }: { filters: VenueFilters }) {
  if (!hasFilters(filters)) {
    return <EmptyState>Chưa có cơ sở nào trên CourtBook. Bạn quay lại sau nhé.</EmptyState>;
  }
  const { q, district, sport, date } = filters;
  const onlyDate = date && !q && !district && !sport;
  return (
    <EmptyState
      action={
        <Link href="/venues" className={buttonVariants()}>
          Xóa bộ lọc
        </Link>
      }
    >
      {onlyDate
        ? 'Ngày này đã kín sân. Thử ngày khác.'
        : date
          ? 'Không còn giờ trống khớp bộ lọc. Thử ngày khác hoặc khu vực gần đó.'
          : 'Không có cơ sở nào khớp bộ lọc. Thử bớt điều kiện tìm.'}
    </EmptyState>
  );
}
