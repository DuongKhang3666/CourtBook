import type { Metadata } from 'next';
import { AuthPage } from '@/components/auth/auth-page';
import { LoginForm } from '@/components/auth/login-form';

export const metadata: Metadata = { title: 'Đăng nhập' };

export default function LoginPage() {
  return (
    <AuthPage title="Đăng nhập" fieldCount={2}>
      <LoginForm />
    </AuthPage>
  );
}
