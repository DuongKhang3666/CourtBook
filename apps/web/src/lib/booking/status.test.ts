import {
  cancellationPolicy,
  cancelledText,
  displayStatus,
  formatCountdown,
  holdAnnouncement,
} from './status';

const at = (instant: string) => Date.parse(instant);

describe('displayStatus', () => {
  const booking = {
    status: 'PENDING_PAYMENT' as const,
    holdExpiresAt: '2026-12-25T03:10:00Z',
    endAt: '2026-12-25T12:00:00Z',
  };

  it('treats an unpaid hold past its end as expired, even before the job has run', () => {
    expect(displayStatus(booking, at('2026-12-25T03:09:59Z'))).toBe('PENDING_PAYMENT');
    expect(displayStatus(booking, at('2026-12-25T03:10:00Z'))).toBe('EXPIRED');
  });

  it('treats a confirmed booking that is over as played', () => {
    const confirmed = { ...booking, status: 'CONFIRMED' as const };
    expect(displayStatus(confirmed, at('2026-12-25T11:00:00Z'))).toBe('CONFIRMED');
    expect(displayStatus(confirmed, at('2026-12-25T12:00:00Z'))).toBe('COMPLETED');
  });
});

describe('cancellationPolicy', () => {
  const start = '2026-12-24T11:00:00Z'; // 18:00 on Thursday in Vietnam

  it('names the exact deadlines of this booking', () => {
    const lines = cancellationPolicy(start, at('2026-12-20T00:00:00Z'));
    expect(lines.map((line) => line.text.replaceAll('\u00a0', ' '))).toEqual([
      'Hủy trước 18:00 T4 23/12: được hoàn 100% tiền cọc.',
      'Hủy sau đó, trước 12:00 T5 24/12: được hoàn 50% tiền cọc.',
      'Hủy sau 12:00 T5 24/12 hoặc không đến: không được hoàn cọc.',
      'Từ 18:00 T5 24/12 (giờ chơi) thì không hủy được nữa.',
    ]);
    expect(lines.some((line) => line.passed)).toBe(false);
  });

  it('marks the deadlines that are already over when the booking is made late', () => {
    const lines = cancellationPolicy(start, at('2026-12-24T02:00:00Z')); // 09:00 the same day
    expect(lines.map((line) => line.passed)).toEqual([true, false, false, false]);
  });
});

it('counts the hold down and announces only three moments', () => {
  expect(formatCountdown(600_000)).toBe('10:00');
  expect(formatCountdown(65_400)).toBe('1:06');
  expect(formatCountdown(1)).toBe('0:01');
  expect(formatCountdown(-5000)).toBe('0:00');

  expect(holdAnnouncement(301_000)).toBe('');
  expect(holdAnnouncement(299_000)).toBe(holdAnnouncement(121_000));
  expect(holdAnnouncement(120_000)).toContain('2 phút');
  expect(holdAnnouncement(0)).toContain('hết');
});

it.each([
  ['CUSTOMER', 'Bạn đã hủy'],
  ['OWNER', 'Chủ sân đã hủy'],
  [null, 'Đã hủy'],
] as const)('a booking cancelled by %s reads "%s"', (cancelledBy, text) => {
  expect(cancelledText({ cancelledBy })).toBe(text);
});
