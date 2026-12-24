// The total the customer saw when pressing "Giữ chỗ", for the checkout page of that booking. Kept
// in the tab (not in the URL), so it survives a reload. Storage can be blocked: then nothing is said.
const key = (bookingId: string) => `courtbook:seen-total:${bookingId}`;

export function rememberSeenTotal(bookingId: string, total: number) {
  try {
    sessionStorage.setItem(key(bookingId), String(total));
  } catch {
    // Only the hint about a changed price is lost
  }
}

export function readSeenTotal(bookingId: string) {
  try {
    const value = sessionStorage.getItem(key(bookingId));
    return value === null ? null : Number(value);
  } catch {
    return null;
  }
}
