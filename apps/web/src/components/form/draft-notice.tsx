import { Button } from '@/components/ui/button';

/** Says that the form shows what was typed last time, not what is saved. */
export function DraftNotice({
  discardLabel = 'Bỏ, dùng bản đã lưu',
  onDiscard,
}: {
  /** For a form of something new, there is no saved version to go back to */
  discardLabel?: string;
  onDiscard: () => void;
}) {
  return (
    <div
      role="status"
      className="flex flex-wrap items-center gap-2 rounded-lg border-2 border-warning bg-card p-3"
    >
      <p className="min-w-0 flex-1 basis-60">
        Đã đưa lại nội dung bạn đang nhập dở. Nội dung này chưa được lưu.
      </p>
      <Button variant="outline" onClick={onDiscard}>
        {discardLabel}
      </Button>
    </div>
  );
}
