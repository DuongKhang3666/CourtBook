import { Button } from '@/components/ui/button';

/** Says that the form shows what was typed last time, not what is saved. */
export function DraftNotice({ onDiscard }: { onDiscard: () => void }) {
  return (
    <div
      role="status"
      className="flex flex-wrap items-center gap-2 rounded-lg border-2 border-warning bg-card p-3"
    >
      <p className="min-w-0 flex-1 basis-60">
        Đã đưa lại nội dung bạn đang nhập dở. Nội dung này chưa được lưu.
      </p>
      <Button variant="outline" onClick={onDiscard}>
        Bỏ, dùng bản đã lưu
      </Button>
    </div>
  );
}
