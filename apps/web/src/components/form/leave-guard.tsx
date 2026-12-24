'use client';

// Asks before typed text is left behind. Reload, closing and other sites get the browser's own
// question. A link inside the app gets ours, because the browser does not see those as leaving.
// "Back" cannot be stopped: what was typed is kept by useDraft and shown again on return.
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { ConfirmDialog } from '@/components/confirm-dialog';

export function LeaveGuard({ when, onLeave }: { when: boolean; onLeave: () => void }) {
  const router = useRouter();
  const [target, setTarget] = useState<string | null>(null);

  useEffect(() => {
    if (!when) return;
    const beforeUnload = (event: BeforeUnloadEvent) => event.preventDefault();
    const click = (event: MouseEvent) => {
      // A new tab or window leaves this page as it is
      if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey) return;
      const link = (event.target as Element).closest?.('a[href]');
      if (!(link instanceof HTMLAnchorElement) || link.target === '_blank') return;
      const url = new URL(link.href);
      const { origin, pathname, search } = window.location;
      // Other sites are asked about by beforeunload. "Skip to content" stays on this page
      if (url.origin !== origin || (url.pathname === pathname && url.search === search)) return;
      // Before Next's <Link> sees it: it does nothing for a prevented click
      event.preventDefault();
      // Also keeps a second form of the same page from asking the same question
      event.stopImmediatePropagation();
      setTarget(url.pathname + url.search + url.hash);
    };
    window.addEventListener('beforeunload', beforeUnload);
    window.addEventListener('click', click, true);
    return () => {
      window.removeEventListener('beforeunload', beforeUnload);
      window.removeEventListener('click', click, true);
    };
  }, [when]);

  return (
    <ConfirmDialog
      open={target !== null}
      title="Bỏ nội dung đang nhập?"
      confirmLabel="Bỏ và rời trang"
      cancelLabel="Ở lại"
      destructive
      onCancel={() => setTarget(null)}
      onConfirm={() => {
        onLeave();
        setTarget(null);
        router.push(target!);
      }}
    >
      <p>Những gì bạn vừa sửa chưa được lưu.</p>
    </ConfirmDialog>
  );
}
