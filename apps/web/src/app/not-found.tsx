import type { Metadata } from 'next';
import Link from 'next/link';
import { PageMessage } from '@/components/page-message';
import { buttonVariants } from '@/components/ui/button';

export const metadata: Metadata = { title: 'Không tìm thấy trang' };

export default function NotFound() {
  return (
    <PageMessage
      title="Không tìm thấy trang"
      actions={
        <Link href="/" className={buttonVariants()}>
          Về trang chủ
        </Link>
      }
    >
      Đường dẫn này không có hoặc đã được đổi. Kiểm tra lại địa chỉ hoặc bắt đầu từ trang chủ.
    </PageMessage>
  );
}
