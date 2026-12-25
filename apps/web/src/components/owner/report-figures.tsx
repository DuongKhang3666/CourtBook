// The three figures of the period, each with the one before it
import type { ReportSummaryResponse } from '@courtbook/shared';
import { formatMoney } from '@/lib/format';
import { compareAmounts, compareRates, formatFullDate, formatRate } from '@/lib/owner/report';

const count = new Intl.NumberFormat('vi-VN');

export function ReportFigures({ report }: { report: ReportSummaryResponse }) {
  const { previousPeriod: before } = report;
  const rate = (value: number | null) => (value === null ? 'Không có giờ mở' : formatRate(value));
  const figures = [
    {
      name: 'Doanh thu',
      value: formatMoney(report.revenue),
      comparison: compareAmounts(report.revenue, before.revenue),
      before: formatMoney(before.revenue),
    },
    {
      name: 'Số đơn',
      value: count.format(report.bookingCount),
      comparison: compareAmounts(report.bookingCount, before.bookingCount),
      before: count.format(before.bookingCount),
    },
    {
      name: 'Tỷ lệ lấp đầy',
      value: rate(report.occupancyRate),
      comparison: compareRates(report.occupancyRate, before.occupancyRate),
      before: rate(before.occupancyRate),
    },
  ];

  return (
    <div className="flex flex-col gap-2">
      <ul className="grid gap-3 md:grid-cols-3">
        {figures.map((figure) => (
          <li
            key={figure.name}
            aria-label={figure.name}
            className="flex flex-col gap-1 rounded-lg border border-court-cover bg-card p-4"
          >
            <p className="font-medium text-muted-foreground">{figure.name}</p>
            <p data-figure className="type-page-title wrap-anywhere tabular-nums">
              {figure.value}
            </p>
            <p className="type-caption">{figure.comparison}</p>
            <p className="type-caption text-muted-foreground tabular-nums">
              Kỳ trước: {figure.before}
            </p>
          </li>
        ))}
      </ul>
      <p className="type-caption text-muted-foreground">
        Kỳ trước là {formatFullDate(before.from)} đến {formatFullDate(before.to)}, dài bằng kỳ đang
        xem. Tính theo ngày chơi. Doanh thu gồm cả phần khách trả tại sân. Tỷ lệ lấp đầy tính theo
        giờ mở cửa hiện tại.
      </p>
    </div>
  );
}
