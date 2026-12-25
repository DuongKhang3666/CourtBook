'use client';

import { loginRequestSchema, type LoginRequest } from '@courtbook/shared';
import { zodResolver } from '@hookform/resolvers/zod';
import Link from 'next/link';
import { useId } from 'react';
import { useForm } from 'react-hook-form';
import type { z } from 'zod';
import { FormError } from '@/components/form/form-error';
import { SubmitButton } from '@/components/form/submit-button';
import { PickedTime } from './picked-time';
import { TextField } from '@/components/form/text-field';
import { ApiError } from '@/lib/api';
import { authHref } from '@/lib/auth/return-path';
import { useLogin } from '@/lib/auth/session';
import { useRedirectWhenSignedIn } from './use-redirect-when-signed-in';
import { useServerError } from '@/components/form/use-server-error';

export function LoginForm() {
  const { isSignedIn, next } = useRedirectWhenSignedIn();
  const login = useLogin();
  // Two types: what the inputs hold, and what the schema produces (email trimmed and lowercased)
  const form = useForm<z.input<typeof loginRequestSchema>, unknown, LoginRequest>({
    resolver: zodResolver(loginRequestSchema),
    defaultValues: { email: '', password: '' },
  });
  const { register, handleSubmit, setFocus, formState } = form;
  const serverError = useServerError(form, ['email', 'password']);
  const formErrorId = useId();

  const wrongCredentials = serverError.formError?.code === 'INVALID_CREDENTIALS';

  const onSubmit = handleSubmit(async (values) => {
    serverError.clear();
    try {
      await login.mutateAsync(values);
    } catch (error) {
      serverError.show(error);
      // The API does not say which of the two is wrong, so start again from the first
      if (error instanceof ApiError && error.code === 'INVALID_CREDENTIALS') {
        setFocus('email', { shouldSelect: true });
      }
    }
  });

  if (isSignedIn) return <p role="status">Bạn đã đăng nhập. Đang chuyển trang…</p>;

  return (
    // "post": if the form is ever sent before JavaScript runs, the password stays out of the URL
    <form method="post" noValidate onSubmit={onSubmit} className="flex flex-col gap-4">
      <PickedTime next={next} step="đăng nhập" />
      <TextField
        label="Email"
        type="email"
        autoComplete="username"
        aria-describedby={wrongCredentials ? formErrorId : undefined}
        error={formState.errors.email?.message}
        {...register('email')}
      />
      <TextField
        label="Mật khẩu"
        type="password"
        autoComplete="current-password"
        aria-describedby={wrongCredentials ? formErrorId : undefined}
        error={formState.errors.password?.message}
        {...register('password')}
      />
      {serverError.formError && (
        <FormError id={formErrorId} error={serverError.formError} autoFocus={!wrongCredentials} />
      )}
      <SubmitButton pending={formState.isSubmitting} pendingLabel="Đang đăng nhập…">
        Đăng nhập
      </SubmitButton>
      <p className="flex flex-wrap items-center gap-x-1">
        Chưa có tài khoản?
        <Link
          href={authHref('/register', next)}
          className="inline-flex min-h-11 items-center px-1 font-medium text-primary underline underline-offset-4"
        >
          Đăng ký
        </Link>
      </p>
    </form>
  );
}
