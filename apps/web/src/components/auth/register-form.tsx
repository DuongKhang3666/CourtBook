'use client';

import { registerRequestSchema, UserRole, type RegisterRequest } from '@courtbook/shared';
import { zodResolver } from '@hookform/resolvers/zod';
import Link from 'next/link';
import { useForm } from 'react-hook-form';
import type { z } from 'zod';
import { FormError } from '@/components/form/form-error';
import { SubmitButton } from '@/components/form/submit-button';
import { PickedTime } from './picked-time';
import { TextField } from '@/components/form/text-field';
import { authHref } from '@/lib/auth/return-path';
import { useRegister } from '@/lib/auth/session';
import { useRedirectWhenSignedIn } from './use-redirect-when-signed-in';
import { useServerError } from '@/components/form/use-server-error';

const ROLE_OPTIONS = [
  { value: UserRole.CUSTOMER, label: 'Khách đặt sân', description: 'Tìm giờ trống và đặt sân' },
  { value: UserRole.OWNER, label: 'Chủ sân', description: 'Quản lý sân, giá và lịch' },
];

export function RegisterForm() {
  const { isSignedIn, next } = useRedirectWhenSignedIn();
  const createAccount = useRegister();
  const form = useForm<z.input<typeof registerRequestSchema>, unknown, RegisterRequest>({
    resolver: zodResolver(registerRequestSchema),
    defaultValues: {
      role: UserRole.CUSTOMER,
      fullName: '',
      phone: '',
      email: '',
      password: '',
    },
  });
  const { register, handleSubmit, formState } = form;
  // Same order as the inputs below
  const serverError = useServerError(form, ['role', 'fullName', 'phone', 'email', 'password']);
  const { errors } = formState;

  const onSubmit = handleSubmit(async (values) => {
    serverError.clear();
    try {
      await createAccount.mutateAsync(values);
    } catch (error) {
      serverError.show(error);
    }
  });

  if (isSignedIn) return <p role="status">Bạn đã đăng nhập. Đang chuyển trang…</p>;

  return (
    // "post": if the form is ever sent before JavaScript runs, the password stays out of the URL
    <form method="post" noValidate onSubmit={onSubmit} className="flex flex-col gap-4">
      <PickedTime next={next} step="đăng ký" />
      <fieldset>
        <legend className="mb-1 font-medium">Bạn đăng ký với vai trò</legend>
        <div className="grid gap-2 sm:grid-cols-2">
          {ROLE_OPTIONS.map((option) => (
            <label
              key={option.value}
              className="flex cursor-pointer items-start gap-3 rounded-lg border border-input p-3 has-checked:border-primary has-checked:ring-1 has-checked:ring-primary"
            >
              <input
                type="radio"
                value={option.value}
                className="mt-0.5 size-5 shrink-0 accent-primary"
                {...register('role')}
              />
              <span>
                <span className="block font-medium">{option.label}</span>
                <span className="type-caption block text-muted-foreground">
                  {option.description}
                </span>
              </span>
            </label>
          ))}
        </div>
      </fieldset>
      <TextField
        label="Họ và tên"
        autoComplete="name"
        error={errors.fullName?.message}
        {...register('fullName')}
      />
      <TextField
        label="Số điện thoại"
        type="tel"
        autoComplete="tel"
        error={errors.phone?.message}
        {...register('phone')}
      />
      <TextField
        label="Email"
        type="email"
        autoComplete="username"
        error={errors.email?.message}
        {...register('email')}
      />
      <TextField
        label="Mật khẩu"
        type="password"
        autoComplete="new-password"
        hint="Ít nhất 8 ký tự."
        error={errors.password?.message}
        {...register('password')}
      />
      {serverError.formError && <FormError error={serverError.formError} />}
      <SubmitButton pending={formState.isSubmitting} pendingLabel="Đang đăng ký…">
        Đăng ký
      </SubmitButton>
      <p className="flex flex-wrap items-center gap-x-1">
        Đã có tài khoản?
        <Link
          href={authHref('/login', next)}
          className="inline-flex min-h-11 items-center px-1 font-medium text-primary underline underline-offset-4"
        >
          Đăng nhập
        </Link>
      </p>
    </form>
  );
}
