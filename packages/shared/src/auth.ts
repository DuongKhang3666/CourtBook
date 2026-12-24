import { z } from 'zod';
import { UserRole, userRoleSchema } from './enums';
import { emailSchema, idSchema, inputStringSchema, phoneSchema, textSchema } from './fields';

/** Public sign-up. ADMIN is not accepted here: admins are only created by the seed. */
export const registerRequestSchema = z.object({
  email: emailSchema,
  password: inputStringSchema('Vui lòng nhập mật khẩu.')
    .min(8, 'Mật khẩu cần ít nhất 8 ký tự.')
    // Hashing a huge password is slow, so an unlimited length would let anyone overload the API
    .max(128, 'Mật khẩu tối đa 128 ký tự.'),
  fullName: textSchema(100, 'Vui lòng nhập họ và tên.'),
  phone: phoneSchema,
  role: userRoleSchema.extract([UserRole.CUSTOMER, UserRole.OWNER], {
    error: 'Vui lòng chọn tài khoản khách hoặc chủ sân.',
  }),
});
export type RegisterRequest = z.infer<typeof registerRequestSchema>;

/** Only checks that a password was typed. Whether it is right is answered by INVALID_CREDENTIALS. */
export const loginRequestSchema = z.object({
  email: emailSchema,
  password: inputStringSchema('Vui lòng nhập mật khẩu.')
    .min(1, 'Vui lòng nhập mật khẩu.')
    .max(128, 'Mật khẩu tối đa 128 ký tự.'),
});
export type LoginRequest = z.infer<typeof loginRequestSchema>;

/** The signed-in user. Never add the password hash. */
export const userSchema = z.object({
  id: idSchema,
  email: z.string(),
  fullName: z.string(),
  phone: z.string(),
  role: userRoleSchema,
});
export type User = z.infer<typeof userSchema>;

/**
 * Response of register, login, refresh and me. Tokens are not in the body, they travel in
 * httpOnly cookies. Refresh and logout have no request body, logout answers 204.
 */
export const authResponseSchema = z.object({ user: userSchema });
export type AuthResponse = z.infer<typeof authResponseSchema>;
