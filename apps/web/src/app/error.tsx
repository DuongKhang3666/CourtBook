'use client';

import { CrashMessage, type CrashProps } from '@/components/crash-message';

export default function ErrorPage(props: CrashProps) {
  return <CrashMessage {...props} />;
}
