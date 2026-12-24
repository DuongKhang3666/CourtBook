import type { Metadata } from 'next';
import { AuthPage } from '@/components/auth/auth-page';
import { RegisterForm } from '@/components/auth/register-form';

export const metadata: Metadata = { title: 'Đăng ký' };

export default function RegisterPage() {
  return (
    <AuthPage title="Đăng ký" fieldCount={5}>
      <RegisterForm />
    </AuthPage>
  );
}
