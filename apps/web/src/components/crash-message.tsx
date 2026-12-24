'use client';

import Link from 'next/link';
import { useEffect } from 'react';
import { PageMessage } from '@/components/page-message';
import { Button, buttonVariants } from '@/components/ui/button';

export type CrashProps = {
  error: Error & { digest?: string };
  /** From Next.js: renders the failed part again, fetching its data anew */
  retry: () => void;
};

/** Shown by the error boundaries when a page throws while rendering. */
export function CrashMessage({ error, retry }: CrashProps) {
  useEffect(() => console.error(error), [error]);

  return (
    <div role="alert">
      <PageMessage
        title="Trang này đang gặp sự cố"
        actions={
          <>
            <Button onClick={retry}>Thử lại</Button>
            <Link href="/" className={buttonVariants({ variant: 'outline' })}>
              Về trang chủ
            </Link>
          </>
        }
      >
        Lỗi không phải do bạn. Thử lại sau ít phút.
        {/* The code of a server error, to find it in the server log */}
        {error.digest && <span className="type-caption block">Mã lỗi: {error.digest}</span>}
      </PageMessage>
    </div>
  );
}
