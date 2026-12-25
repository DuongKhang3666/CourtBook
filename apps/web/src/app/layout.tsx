import type { Metadata } from 'next';
import { Archivo } from 'next/font/google';
import { LockedAccountNotice } from '@/components/auth/locked-account-notice';
import { SiteHeader } from '@/components/layout/site-header';
import { Providers } from '@/components/providers';
import { RefreshOnNewDay } from '@/components/refresh-on-new-day';
import './globals.css';

// Variable font: all weights plus the width axis, with Vietnamese glyphs
const archivo = Archivo({
  subsets: ['latin', 'vietnamese'],
  axes: ['wdth'],
  variable: '--font-archivo',
});

export const metadata: Metadata = {
  title: { default: 'CourtBook', template: '%s · CourtBook' },
  description: 'Đặt sân cầu lông và pickleball',
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="vi" className={archivo.variable}>
      <body className="min-h-dvh">
        <Providers>
          <SiteHeader />
          <LockedAccountNotice />
          <RefreshOnNewDay />
          <main id="main" tabIndex={-1} className="mx-auto max-w-content px-4 py-8">
            {children}
          </main>
        </Providers>
      </body>
    </html>
  );
}
