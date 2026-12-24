'use client';

import type { ReportSummaryResponse } from '@courtbook/shared';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { EmptyState } from '@/components/empty-state';
import { ErrorState } from '@/components/error-state';
import { buttonVariants } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import {
  dayAndMonth,
  formatDate,
  formatMinute,
  formatMoney,
  formatShortMoney,
  formatTimeRangeOfDay,
  todayInVietnam,
} from '@/lib/format';
import { useOwnerVenues, useReport } from '@/lib/owner/api';
import {
  axisTop,
  checkReportFilter,
  formatFullDate,
  formatRate,
  reportFilterOf,
  reportHref,
} from '@/lib/owner/report';
import { ColumnChart, DENSE } from './column-chart';
import { ReportFigures } from './report-figures';
import { ReportFilterForm } from './report-filter';

export function ReportDashboard() {
  const router = useRouter();
  const today = todayInVietnam();
  const filter = reportFilterOf(useSearchParams(), today);
  const { query: asked, errors = {} } = checkReportFilter(filter);
  const venues = useOwnerVenues();
  const report = useReport(asked);

  return (
    <div className="flex flex-col gap-5">
      <h1 className="type-page-title">Báo cáo</h1>
      {venues.data?.items.length === 0 ? (
        <EmptyState
          action={
            <Link href="/owner/venues/new" className={buttonVariants()}>
              Thêm cơ sở
            </Link>
          }
        >
          Bạn chưa có cơ sở nào nên chưa có số liệu.
        </EmptyState>
      ) : venues.data ? (
        <>
          <ReportFilterForm
            // Back and forward put the fields in step with the address again
            key={`${filter.venueId}|${filter.from}|${filter.to}`}
            value={filter}
            errors={errors}
            venues={venues.data.items}
            onApply={(next) => router.push(reportHref(next, today), { scroll: false })}
          />
          {!asked ? (
            <p>Sửa bộ lọc ở trên để xem số liệu.</p>
          ) : report.data ? (
            <Report report={report.data} />
          ) : report.error ? (
            <ErrorState
              message={report.error.message}
              onRetry={() => void report.refetch()}
              pending={report.isFetching}
            />
          ) : (
            <ReportSkeleton />
          )}
        </>
      ) : venues.error ? (
        <ErrorState
          message={venues.error.message}
          onRetry={() => void venues.refetch()}
          pending={venues.isFetching}
        />
      ) : (
        <ReportSkeleton />
      )}
    </div>
  );
}

function ReportSkeleton() {
  return (
    <div role="status" className="grid gap-3 md:grid-cols-3">
      <span className="sr-only">Đang tải số liệu</span>
      <Skeleton className="h-32" />
      <Skeleton className="h-32" />
      <Skeleton className="h-32" />
      <Skeleton className="h-64 md:col-span-3" />
    </div>
  );
}

function Report({ report }: { report: ReportSummaryResponse }) {
  const days = report.revenueByDay;
  const hours = report.occupancyByHour;
  const largest = Math.max(0, ...days.map((day) => day.revenue));
  const hourName = (hour: number) => formatTimeRangeOfDay(hour * 60, (hour + 1) * 60);

  return (
    <>
      <p className="font-medium">
        Từ {formatFullDate(report.from)} đến {formatFullDate(report.to)}
      </p>
      <ReportFigures report={report} />
      <div className="grid gap-5 lg:grid-cols-2">
        {largest === 0 ? (
          <Empty title="Doanh thu theo ngày">Không có doanh thu trong khoảng này.</Empty>
        ) : (
          <ColumnChart
            title="Doanh thu theo ngày"
            nameHeading="Ngày"
            valueHeading="Doanh thu"
            top={axisTop(largest)}
            formatTick={formatShortMoney}
            // About six dates on a phone; in a long range one a month
            tickEvery={days.length > DENSE ? 30 : Math.ceil(days.length / 6)}
            columns={days.map((day) => ({
              key: day.date,
              tick: dayAndMonth(day.date),
              name: `${formatDate(day.date)}/${day.date.slice(0, 4)}`,
              text: formatMoney(day.revenue),
              value: day.revenue,
            }))}
          />
        )}
        {hours.length === 0 ? (
          <Empty title="Tỷ lệ lấp đầy theo khung giờ">Không có giờ nào mở trong khoảng này.</Empty>
        ) : (
          <ColumnChart
            title="Tỷ lệ lấp đầy theo khung giờ"
            nameHeading="Khung giờ"
            valueHeading="Lấp đầy"
            top={1}
            formatTick={formatRate}
            tickEvery={Math.ceil(hours.length / 6)}
            columns={hours.map(({ hour, occupancyRate }) => ({
              key: String(hour),
              tick: formatMinute(hour * 60),
              name: hourName(hour),
              text: occupancyRate === null ? 'Không mở' : formatRate(occupancyRate),
              value: occupancyRate,
            }))}
          />
        )}
      </div>
    </>
  );
}

function Empty({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section aria-label={title} className="flex flex-col gap-2">
      <h2 className="type-section-title">{title}</h2>
      <EmptyState>{children}</EmptyState>
    </section>
  );
}
