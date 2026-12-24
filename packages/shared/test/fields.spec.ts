import type { z } from 'zod';
import {
  createBlockRequestSchema,
  createCourtRequestSchema,
  createVenueRequestSchema,
  createWalkInRequestSchema,
  loginRequestSchema,
  phoneSchema,
  priceRuleSchema,
  registerRequestSchema,
  rejectVenueRequestSchema,
  venueListQuerySchema,
} from '../src';

// How the building blocks in fields.ts treat what people really type, paste or autofill

const account = {
  email: 'khach@example.test',
  password: 'mat-khau-dai',
  fullName: 'Khách Thử',
  phone: '0900000000',
  role: 'CUSTOMER',
};
const venue = {
  name: 'Sân Thử Nghiệm',
  address: '1 Đường Thử',
  district: 'Quận 1',
  city: 'TP.HCM',
  phone: '0900000000',
  openMinute: 300,
  closeMinute: 1320,
};
const range = { date: '2026-12-24', startMinute: 1080, endMinute: 1170 };

const messagesOf = (schema: z.ZodType, input: unknown) =>
  schema.safeParse(input).error?.issues.map((issue) => issue.message) ?? [];

describe('phone numbers', () => {
  it.each([
    '0912345678',
    ' 0912 345 678 ',
    '0912.345.678',
    '0912-345-678',
    '(0912) 345 678',
    '+84912345678',
    '+84 912 345 678',
    '+84 (0) 912 345 678',
    '84912345678',
    '0912\u00a0345\u00a0678', // no-break spaces
    '\u202a0912345678\u202c', // copied from a contact list
  ])('stores %j as 0912345678', (input) => {
    expect(phoneSchema.parse(input)).toBe('0912345678');
  });

  it('keeps landline numbers of 11 digits', () => {
    expect(phoneSchema.parse('028 3812 3456')).toBe('02838123456');
  });

  it.each(['912345678', '+1 202 555 0100', '0912 345', '0912345678901', '0912x345678', '+', '84'])(
    'refuses %j',
    (input) => {
      expect(phoneSchema.safeParse(input).success).toBe(false);
    },
  );

  it('may stay empty for a walk-in, but may not be wrong', () => {
    const walkIn = { ...range, customerName: 'Khách lẻ' };

    expect(createWalkInRequestSchema.parse({ ...walkIn, customerPhone: ' ' }).customerPhone).toBe(
      undefined,
    );
    expect(createWalkInRequestSchema.safeParse(walkIn).success).toBe(true);
    expect(createWalkInRequestSchema.safeParse({ ...walkIn, customerPhone: '12' }).success).toBe(
      false,
    );
  });
});

describe('an empty required field says which one it is', () => {
  const walkIn = { ...range, customerName: 'Khách lẻ' };
  const rule = { dayType: 'WEEKDAY', startMinute: 300, endMinute: 1020, pricePerHour: 80_000 };

  it.each<[string, z.ZodType, object, string]>([
    ['Vui lòng nhập email.', registerRequestSchema, account, 'email'],
    ['Vui lòng nhập email.', loginRequestSchema, account, 'email'],
    ['Vui lòng nhập mật khẩu.', loginRequestSchema, account, 'password'],
    ['Vui lòng nhập họ và tên.', registerRequestSchema, account, 'fullName'],
    ['Vui lòng nhập số điện thoại.', registerRequestSchema, account, 'phone'],
    ['Vui lòng nhập tên cơ sở.', createVenueRequestSchema, venue, 'name'],
    ['Vui lòng nhập địa chỉ.', createVenueRequestSchema, venue, 'address'],
    ['Vui lòng nhập quận/huyện.', createVenueRequestSchema, venue, 'district'],
    ['Vui lòng nhập tỉnh/thành phố.', createVenueRequestSchema, venue, 'city'],
    ['Vui lòng nhập số điện thoại.', createVenueRequestSchema, venue, 'phone'],
    ['Vui lòng nhập tên sân.', createCourtRequestSchema, { sport: 'BADMINTON' }, 'name'],
    ['Vui lòng chọn môn.', createCourtRequestSchema, { name: 'Sân 1' }, 'sport'],
    ['Vui lòng nhập tên khách.', createWalkInRequestSchema, walkIn, 'customerName'],
    ['Vui lòng nhập lý do từ chối.', rejectVenueRequestSchema, {}, 'reason'],
  ])('%s', (message, schema, valid, field) => {
    expect(messagesOf(schema, { ...valid, [field]: '' })).toEqual([message]);
    expect(messagesOf(schema, { ...valid, [field]: undefined })).toEqual([message]);
  });

  it.each([undefined, null, NaN])('a number or date left out as %s', (empty) => {
    expect(messagesOf(priceRuleSchema, { ...rule, pricePerHour: empty })).toEqual([
      'Vui lòng nhập giá.',
    ]);
    expect(messagesOf(createVenueRequestSchema, { ...venue, openMinute: empty })).toEqual([
      'Vui lòng chọn giờ.',
    ]);
    expect(messagesOf(createBlockRequestSchema, { ...range, date: empty })).toEqual([
      'Vui lòng chọn ngày.',
    ]);
  });
});

describe('text on one line', () => {
  const nameIsAccepted = (fullName: string) =>
    registerRequestSchema.safeParse({ ...account, fullName }).success;

  it.each([
    ['zero-width spaces', '\u200b\u200b'],
    ['a zero-width joiner', '\u200d'],
    ['a soft hyphen', '\u00ad'],
    ['a Hangul filler', '\u3164'],
    ['spaces of any kind', ' \u00a0\u3000'],
    ['a lone accent', '\u0301'],
  ])('refuses a name made only of %s', (_case, name) => {
    expect(messagesOf(registerRequestSchema, { ...account, fullName: name })).toEqual([
      'Vui lòng nhập họ và tên.',
    ]);
  });

  it.each([
    ['a line break', 'Nguyễn\nAn'],
    ['a carriage return', 'Nguyễn\rAn'],
    ['a tab', 'Nguyễn\tAn'],
    ['a line separator', 'Nguyễn\u2028An'],
    ['an escape character', 'Nguyễn\u001b[31mAn'],
    ['a delete character', 'Nguyễn\u007fAn'],
    ['a right-to-left override', 'Nguyễn \u202enA'],
    ['a direction isolate', 'Nguyễn \u2067An\u2069'],
  ])('refuses a name with %s', (_case, name) => {
    expect(nameIsAccepted(name)).toBe(false);
  });

  it.each(['An', 'Đỗ Thị Ưu Ái', "O'Brien-Lê", '李雷', 'Sân 1 (VIP) – 🏸'])(
    'accepts %j',
    (name) => {
      expect(nameIsAccepted(name)).toBe(true);
    },
  );

  it('accepts both ways to write Vietnamese accents and stores one of them', () => {
    const name = 'Nguyễn Thị Thuỷ Tiên';
    const decomposed = name.normalize('NFD');
    expect(decomposed).not.toBe(name);

    expect(registerRequestSchema.parse({ ...account, fullName: name }).fullName).toBe(name);
    expect(registerRequestSchema.parse({ ...account, fullName: decomposed }).fullName).toBe(name);
    // The search box has to follow, or it would not find that name
    expect(venueListQuerySchema.parse({ q: decomposed }).q).toBe(name);
  });
});

describe('text areas', () => {
  const description = (value: string) =>
    createVenueRequestSchema.safeParse({ ...venue, description: value });
  const note = (value: string) =>
    createBlockRequestSchema.safeParse({ ...range, note: value }).success;

  it('keep line breaks and may stay empty', () => {
    const text = 'Có chỗ gửi xe.\r\n\r\n\t- Căng tin\n\t- Phòng tắm';

    expect(description(text).data?.description).toBe(text);
    expect(rejectVenueRequestSchema.safeParse({ reason: 'Thiếu ảnh.\nSai địa chỉ.' }).success).toBe(
      true,
    );
    expect(note('Dòng 1\nDòng 2')).toBe(true);
    expect(note('')).toBe(true);
  });

  it('still refuse other control characters and reversed text', () => {
    expect(note('a\u0007b')).toBe(false);
    expect(note('a\u202eb')).toBe(false);
    expect(description('a\u0000b').success).toBe(false);
  });
});

describe('image addresses of a venue', () => {
  const accepts = (url: string) =>
    createVenueRequestSchema.safeParse({ ...venue, imageUrls: [url] }).success;

  // The demo venues have such pictures. Their owner must be able to send them back unchanged.
  it.each(['/images/venues/court-1.webp', 'https://example.test/a.jpg'])('accept %s', (url) => {
    expect(accepts(url)).toBe(true);
  });

  it.each([
    '//evil.example.test/images/a.webp',
    '/images/../api/v1/auth/logout.png',
    '/images\\evil.png',
    '/api/v1/venues',
    'images/a.webp',
    'javascript:alert(1)//images/a.webp',
    'data:image/png;base64,AAAA',
    '',
  ])('refuse %j', (url) => {
    expect(accepts(url)).toBe(false);
  });
});
