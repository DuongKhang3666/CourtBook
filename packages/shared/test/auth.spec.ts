import { loginRequestSchema, registerRequestSchema, userSchema } from '../src';

const valid = {
  email: 'khach@example.test',
  password: 'mat-khau-dai',
  fullName: 'Khách Thử',
  phone: '0900000000',
  role: 'CUSTOMER',
};
const accepts = (change: object) =>
  registerRequestSchema.safeParse({ ...valid, ...change }).success;

describe('registerRequestSchema', () => {
  it('accepts CUSTOMER and OWNER', () => {
    expect(accepts({ role: 'CUSTOMER' })).toBe(true);
    expect(accepts({ role: 'OWNER' })).toBe(true);
  });

  it('refuses ADMIN, unknown and missing roles', () => {
    expect(accepts({ role: 'ADMIN' })).toBe(false);
    expect(accepts({ role: 'customer' })).toBe(false);
    expect(accepts({ role: undefined })).toBe(false);
  });

  it('trims the email and makes it lowercase', () => {
    expect(registerRequestSchema.parse({ ...valid, email: '  Khach@Example.TEST ' }).email).toBe(
      'khach@example.test',
    );
  });

  it.each([
    ['a broken email', { email: 'khach@' }],
    ['a short password', { password: '1234567' }],
    ['a huge password', { password: 'a'.repeat(129) }],
    ['a blank name', { fullName: '   ' }],
    ['a phone with letters', { phone: '09000abcde' }],
    ['a phone without the leading 0', { phone: '9000000000' }],
  ])('refuses %s', (_case, change) => {
    expect(accepts(change)).toBe(false);
  });
});

it('login does not apply the password rules of sign-up', () => {
  expect(loginRequestSchema.safeParse({ email: valid.email, password: 'short' }).success).toBe(
    true,
  );
});

it('userSchema removes the password hash', () => {
  const row = {
    id: '3f0c8a52-6d0b-4c38-9a77-0d6f3d1f2b11',
    email: valid.email,
    fullName: valid.fullName,
    phone: valid.phone,
    role: 'CUSTOMER',
    passwordHash: 'secret',
  };

  expect(userSchema.parse(row)).not.toHaveProperty('passwordHash');
});
