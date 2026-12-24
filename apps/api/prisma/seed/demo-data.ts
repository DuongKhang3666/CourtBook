import type { Sport, UserRole, VenueStatus } from '../../src/generated/prisma/client';
import { demoId } from './ids';
import type { PriceRule } from './rules';

// The fixed part of the demo: people, venues, courts and prices. Everything is made up.
// Emails use example.test, a domain that can never exist. Phone numbers are 0900000xxx.

/** Public on purpose: visitors sign in with it. */
export const DEMO_PASSWORD = 'courtbook-demo';
/** Only for a database on this machine. Anywhere else SEED_ADMIN_PASSWORD is required. */
export const LOCAL_ADMIN_PASSWORD = 'courtbook-admin';

export type DemoUser = {
  id: string;
  email: string;
  fullName: string;
  phone: string;
  role: UserRole;
};

const user = (number: number, role: UserRole, name: string, fullName: string): DemoUser => ({
  id: demoId('user', number),
  email: `demo.${name}@example.test`,
  fullName,
  phone: `09000000${String(number).padStart(2, '0')}`,
  role,
});

export const ADMIN = user(1, 'ADMIN', 'admin', 'Quản Trị Demo');
export const OWNERS = [
  user(11, 'OWNER', 'chusan1', 'Lâm Hải Đăng'),
  user(12, 'OWNER', 'chusan2', 'Tạ Thu Phương'),
] as const;
export const CUSTOMERS = [
  user(21, 'CUSTOMER', 'khach1', 'Đỗ Minh Khôi'),
  user(22, 'CUSTOMER', 'khach2', 'Vũ Ngọc Hân'),
  user(23, 'CUSTOMER', 'khach3', 'Phan Quốc Việt'),
  user(24, 'CUSTOMER', 'khach4', 'Hồ Thị Mỹ Duyên'),
  user(25, 'CUSTOMER', 'khach5', 'Châu Gia Huy'),
] as const;

/** How the staff writes down people who call or walk in. */
export const WALK_IN_NAMES = [
  'Anh Tuấn',
  'Chị Hoa',
  'Chú Bình',
  'Anh Dũng',
  'Chị Lan',
  'Cô Mai',
  'Anh Phúc',
  'Bạn Trang',
  'Bạn Nam',
  'Anh Long',
  'Chị Thảo',
  'Nhóm sinh viên',
  'Nhóm văn phòng',
] as const;
/** Groups that play at the same time every day. */
export const REGULAR_NAMES = ['Nhóm cô Hạnh', 'Nhóm anh Sơn', 'CLB Bình Minh', 'Nhóm 6 giờ tối'];

const hour = (hours: number) => hours * 60;
const LUNCH_ENDS = hour(14);
const PEAK_STARTS = hour(17);
const PEAK_ENDS = hour(21);

type Prices = {
  /** Weekdays: quiet hours, and 17:00-21:00 */
  weekday: [quiet: number, peak: number];
  /** Weekends: until 14:00, and the rest of the day */
  weekend: [early: number, late: number];
};

/** Covers every minute from opening to closing on both kinds of day. */
function priceRules(openMinute: number, closeMinute: number, prices: Prices): PriceRule[] {
  const [quiet, peak] = prices.weekday;
  const [early, late] = prices.weekend;
  return [
    { dayType: 'WEEKDAY', startMinute: openMinute, endMinute: PEAK_STARTS, pricePerHour: quiet },
    { dayType: 'WEEKDAY', startMinute: PEAK_STARTS, endMinute: PEAK_ENDS, pricePerHour: peak },
    { dayType: 'WEEKDAY', startMinute: PEAK_ENDS, endMinute: closeMinute, pricePerHour: quiet },
    { dayType: 'WEEKEND', startMinute: openMinute, endMinute: LUNCH_ENDS, pricePerHour: early },
    { dayType: 'WEEKEND', startMinute: LUNCH_ENDS, endMinute: closeMinute, pricePerHour: late },
  ];
}

export type DemoCourt = { id: string; name: string; sport: Sport; priceRules: PriceRule[] };
export type DemoVenue = {
  id: string;
  ownerId: string;
  slug: string;
  name: string;
  description: string;
  address: string;
  district: string;
  city: string;
  phone: string;
  openMinute: number;
  closeMinute: number;
  status: VenueStatus;
  rejectionReason: string | null;
  images: string[];
  courts: DemoCourt[];
};

type VenueInput = Omit<
  DemoVenue,
  'id' | 'ownerId' | 'city' | 'phone' | 'images' | 'courts' | 'rejectionReason'
> & {
  owner: DemoUser;
  /**
   * Numbers of the files public/images/venues/court-N.webp in the web app, the cover first.
   * 1, 2 and 6 show badminton, 3, 4 and 7 pickleball, 5 and 8 fit both.
   */
  images: number[];
  courts: { sport: Sport; count: number; prices: Prices }[];
  rejectionReason?: string;
};

const SPORT_NAMES: Record<Sport, string> = { BADMINTON: 'cầu lông', PICKLEBALL: 'pickleball' };

function venue(number: number, { owner, images, courts, ...input }: VenueInput): DemoVenue {
  return {
    ...input,
    id: demoId('venue', number),
    ownerId: owner.id,
    city: 'TP. Hồ Chí Minh',
    phone: `09000000${50 + number}`,
    rejectionReason: input.rejectionReason ?? null,
    images: images.map((image) => `/images/venues/court-${image}.webp`),
    courts: courts
      .flatMap(({ sport, count, prices }) =>
        Array.from({ length: count }, (_, index) => ({
          // The sport is only worth saying when the venue has both
          name: courts.length > 1 ? `Sân ${SPORT_NAMES[sport]} ${index + 1}` : `Sân ${index + 1}`,
          sport,
          priceRules: priceRules(input.openMinute, input.closeMinute, prices),
        })),
      )
      .map((court, index) => ({ id: demoId('court', number * 100 + index + 1), ...court })),
  };
}

export const VENUES: DemoVenue[] = [
  venue(1, {
    owner: OWNERS[0],
    slug: 'cau-long-may-tre',
    name: 'Cầu lông Mây Tre',
    description:
      'Nhà thi đấu 5 sân thảm, trần cao 9 m, đèn chống chói.\nCó chỗ gửi xe máy miễn phí, phòng thay đồ và căng tin nhỏ.',
    address: '18 Đường Gió Nồm',
    district: 'Quận 7',
    openMinute: hour(5),
    closeMinute: hour(23),
    status: 'ACTIVE',
    images: [1, 2],
    courts: [
      {
        sport: 'BADMINTON',
        count: 5,
        prices: { weekday: [80_000, 120_000], weekend: [110_000, 140_000] },
      },
    ],
  }),
  venue(2, {
    owner: OWNERS[1],
    slug: 'pickleball-sao-khue',
    name: 'Pickleball Sao Khuê',
    description:
      '4 sân pickleball có mái che, mặt sân acrylic, mở đến nửa đêm.\nCho thuê vợt và bóng tại quầy.',
    address: '205 Đường Bến Sương',
    district: 'Thành phố Thủ Đức',
    openMinute: hour(6),
    closeMinute: hour(24),
    status: 'ACTIVE',
    images: [3, 7],
    courts: [
      {
        sport: 'PICKLEBALL',
        count: 4,
        prices: { weekday: [150_000, 220_000], weekend: [200_000, 260_000] },
      },
    ],
  }),
  venue(3, {
    owner: OWNERS[0],
    slug: 'nha-thi-dau-ben-gio',
    name: 'Nhà thi đấu Bến Gió',
    description:
      '2 sân cầu lông và 2 sân pickleball trong cùng một nhà thi đấu.\nCó ghế ngồi chờ, nước uống và bãi giữ ô tô.',
    address: '9 Đường Hoa Lau',
    district: 'Quận Bình Thạnh',
    openMinute: hour(6),
    closeMinute: hour(22),
    status: 'ACTIVE',
    images: [5, 8],
    courts: [
      {
        sport: 'BADMINTON',
        count: 2,
        prices: { weekday: [90_000, 140_000], weekend: [120_000, 160_000] },
      },
      {
        sport: 'PICKLEBALL',
        count: 2,
        prices: { weekday: [140_000, 200_000], weekend: [180_000, 240_000] },
      },
    ],
  }),
  venue(4, {
    owner: OWNERS[1],
    slug: 'cau-long-hem-nang',
    name: 'Cầu lông Hẻm Nắng',
    description:
      '3 sân cầu lông giá mềm trong hẻm yên tĩnh, hợp cho nhóm bạn và người mới chơi.\nCó cho mượn vợt.',
    address: '47/3 Đường Lá Me',
    district: 'Quận Gò Vấp',
    openMinute: hour(5.5),
    closeMinute: hour(22.5),
    status: 'ACTIVE',
    images: [6, 1],
    courts: [
      {
        sport: 'BADMINTON',
        count: 3,
        prices: { weekday: [60_000, 100_000], weekend: [80_000, 110_000] },
      },
    ],
  }),
  venue(5, {
    owner: OWNERS[0],
    slug: 'pickleball-doi-cat',
    name: 'Pickleball Đồi Cát',
    description: '3 sân pickleball ngoài trời, sắp khai trương.',
    address: '62 Đường Cát Vàng',
    district: 'Quận Tân Bình',
    openMinute: hour(6),
    closeMinute: hour(22),
    status: 'PENDING_APPROVAL',
    images: [4, 3],
    courts: [
      {
        sport: 'PICKLEBALL',
        count: 3,
        prices: { weekday: [120_000, 180_000], weekend: [160_000, 200_000] },
      },
    ],
  }),
  venue(6, {
    owner: OWNERS[1],
    slug: 'cau-long-suoi-mo',
    name: 'Cầu lông Suối Mơ',
    description: '3 sân cầu lông mới sửa lại.',
    address: 'Đường Suối Nhỏ',
    district: 'Quận 12',
    openMinute: hour(6),
    closeMinute: hour(22),
    status: 'REJECTED',
    rejectionReason:
      'Địa chỉ chưa có số nhà nên khách không tìm được sân. Vui lòng bổ sung số nhà rồi lưu lại để gửi duyệt.',
    images: [2, 6],
    courts: [
      {
        sport: 'BADMINTON',
        count: 3,
        prices: { weekday: [70_000, 110_000], weekend: [90_000, 120_000] },
      },
    ],
  }),
];

/** Only these can be booked. */
export const ACTIVE_VENUES = VENUES.filter((venue) => venue.status === 'ACTIVE');
