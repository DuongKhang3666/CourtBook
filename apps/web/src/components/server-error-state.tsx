'use client';

import { useRouter } from 'next/navigation';
import { useTransition } from 'react';
import { ErrorState } from './error-state';

/** The error state of a Server Component: retrying renders the page on the server again. */
export function ServerErrorState({ message }: { message: string }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  return (
    <ErrorState
      message={message}
      pending={pending}
      onRetry={() => startTransition(() => router.refresh())}
    />
  );
}
