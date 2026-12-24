import type { Metadata } from 'next';
import Link from 'next/link';
import { PageMessage } from '@/components/page-message';
import { buttonVariants } from '@/components/ui/button';

export const metadata: Metadata = { title: 'Không tìm thấy cơ sở' };

export default function VenueNotFound() {
  return (
    <PageMessage
      title="Không tìm thấy cơ sở"
      actions={
        <Link href="/venues" className={buttonVariants()}>
          Xem các cơ sở khác
        </Link>
      }
    >
      Đường dẫn này không đúng, hoặc cơ sở đã tạm ngừng nhận khách.
    </PageMessage>
  );
}
