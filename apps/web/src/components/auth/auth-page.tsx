import { Suspense } from 'react';
import { Skeleton } from '@/components/ui/skeleton';

/**
 * Frame of the login and sign-up pages. The forms read `?next=` from the URL, which is unknown at
 * build time, so the server sends this frame with a skeleton and the browser renders the form.
 */
export function AuthPage({
  title,
  fieldCount,
  children,
}: {
  title: string;
  /** Sizes the skeleton like the real form, to avoid a layout jump */
  fieldCount: number;
  children: React.ReactNode;
}) {
  return (
    <div className="flex max-w-md flex-col gap-6">
      <h1 className="type-page-title">{title}</h1>
      <div className="rounded-xl border border-court-cover bg-card p-4 sm:p-6">
        <Suspense
          fallback={
            <div className="flex flex-col gap-4">
              <p className="sr-only">Đang tải biểu mẫu</p>
              {Array.from({ length: fieldCount }, (_, index) => (
                <Skeleton key={index} className="h-18" />
              ))}
              <Skeleton className="h-11" />
              <Skeleton className="h-11" />
            </div>
          }
        >
          {children}
        </Suspense>
      </div>
    </div>
  );
}
