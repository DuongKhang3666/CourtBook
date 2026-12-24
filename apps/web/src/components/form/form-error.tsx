'use client';

import { CircleAlert } from 'lucide-react';
import { useEffect, useRef } from 'react';
import type { ApiError } from '@/lib/api';

/**
 * An error about the whole form. It takes focus when it appears, unless the form moves focus to
 * an input itself (`autoFocus={false}`).
 */
export function FormError({
  id,
  error,
  autoFocus = true,
}: {
  id?: string;
  error: ApiError;
  autoFocus?: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (autoFocus) ref.current?.focus();
  }, [autoFocus, error]);

  return (
    <div
      ref={ref}
      id={id}
      role="alert"
      tabIndex={-1}
      className="flex items-start gap-2 rounded-lg border border-destructive p-3 text-destructive"
    >
      <CircleAlert aria-hidden="true" className="mt-0.5 size-5 shrink-0" strokeWidth={1.75} />
      <div className="min-w-0">
        <p>{error.message}</p>
        {/* For server faults only: the code lets us find the request in the server log */}
        {error.status >= 500 && error.requestId && (
          <p className="type-caption break-all">Mã lỗi: {error.requestId}</p>
        )}
      </div>
    </div>
  );
}
