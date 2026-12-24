import Link from 'next/link';
import { buttonVariants } from '@/components/ui/button';
import { VenueForm } from './venue-form';

export function NewVenue() {
  return (
    <div className="flex flex-col gap-5">
      <Link
        href="/owner/venues"
        className={buttonVariants({ variant: 'link', className: 'self-start px-0' })}
      >
        Cơ sở của tôi
      </Link>
      <h1 className="type-page-title">Thêm cơ sở</h1>
      <p className="max-w-xl">
        Sau khi tạo, thêm sân và bảng giá. Quản trị viên duyệt rồi khách mới nhìn thấy cơ sở.
      </p>
      <VenueForm />
    </div>
  );
}
