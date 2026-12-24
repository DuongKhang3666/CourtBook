/**
 * Says why a long wait is long: the free API server sleeps when nobody visits and needs about a
 * minute to wake. Revealed by CSS after a few seconds, so a fast answer never shows it, and it
 * works before any JavaScript has run.
 */
export function WakingNotice() {
  return (
    <div role="status">
      <div className="appear-late">
        <p className="rounded-lg border-2 border-warning bg-card p-4 font-medium">
          Máy chủ miễn phí đang khởi động, có thể mất khoảng 1 phút. Bạn không cần tải lại trang.
        </p>
      </div>
    </div>
  );
}
