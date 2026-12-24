import type { Metadata } from 'next';
import { Archivo } from 'next/font/google';
import Link from 'next/link';
import './globals.css';

// Variable font: all weights plus the width axis, with Vietnamese glyphs
const archivo = Archivo({
  subsets: ['latin', 'vietnamese'],
  axes: ['wdth'],
  variable: '--font-archivo',
});

export const metadata: Metadata = {
  title: 'CourtBook',
  description: 'Đặt sân cầu lông và pickleball',
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="vi" className={archivo.variable}>
      <body className="min-h-dvh">
        <header className="border-b border-court-cover bg-line">
          <div className="mx-auto max-w-content px-4">
            <Link href="/" className="type-section-title inline-flex min-h-14 items-center">
              CourtBook
            </Link>
          </div>
        </header>
        <main className="mx-auto max-w-content px-4 py-8">{children}</main>
      </body>
    </html>
  );
}
