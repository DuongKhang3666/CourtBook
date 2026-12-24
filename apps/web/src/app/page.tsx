import { APP_TIME_ZONE } from '@courtbook/shared';
import { Check } from 'lucide-react';
import { buttonVariants } from '@/components/ui/button';

// Temporary page to check fonts, Vietnamese diacritics and design tokens. Replaced in milestone 3.
export default function HomePage() {
  return (
    <div className="flex flex-col items-start gap-6">
      <h1 className="type-page-title">Đặt sân cầu lông và pickleball</h1>
      <p className="max-w-prose">
        Trang này đang được xây dựng. Sắp tới bạn có thể xem giờ trống, giữ chỗ và thanh toán thử
        nghiệm ngay tại đây.
      </p>

      <ul className="flex flex-wrap gap-2 text-line">
        <li className="type-numeric bg-court-badminton px-4 py-3">Cầu lông · 18:00 · 60.000đ</li>
        <li className="type-numeric bg-court-pickleball px-4 py-3">Pickleball · 19:30 · 75.000đ</li>
        <li className="type-numeric bg-court-cover px-4 py-3 text-ink">Đã đặt</li>
        <li className="type-numeric flex items-center gap-1 border-2 border-ink bg-ball px-4 py-3 text-ink">
          Đang chọn
          <Check aria-hidden="true" className="size-4" strokeWidth={1.75} />
        </li>
      </ul>

      <p className="type-caption text-muted-foreground">
        Giờ được hiển thị theo múi giờ {APP_TIME_ZONE}. Kiểm tra dấu: ắ ằ ẳ ẵ ặ ứ ừ ử ữ ự ỹ đ ₫
      </p>

      <a href="/api/v1/docs" className={buttonVariants()}>
        Xem tài liệu API
      </a>
    </div>
  );
}
