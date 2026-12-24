'use client';

import { CrashMessage, type CrashProps } from '@/components/crash-message';
import './globals.css';

/** Catches errors of the root layout itself, so it has to bring its own <html>. */
export default function GlobalError(props: CrashProps) {
  return (
    <html lang="vi">
      <body>
        <title>Trang đang gặp sự cố · CourtBook</title>
        <main className="mx-auto max-w-content px-4 py-8">
          <CrashMessage {...props} />
        </main>
      </body>
    </html>
  );
}
