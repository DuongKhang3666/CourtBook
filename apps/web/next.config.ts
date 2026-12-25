import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import type { NextConfig } from 'next';

// Next.js only reads .env files inside apps/web; this project keeps one .env at the repository root
const repoRoot = resolve(process.cwd(), '../..');
const envFile = resolve(repoRoot, '.env');
if (existsSync(envFile)) process.loadEnvFile(envFile);

const apiUrl = process.env.API_URL ?? 'http://localhost:4000';

// Sent with every answer of the web server. The API sets its own for requests made directly to it.
const securityHeaders = [
  // No other site may show these pages in a frame and trick people into clicking (clickjacking)
  { key: 'Content-Security-Policy', value: "frame-ancestors 'none'" },
  { key: 'X-Frame-Options', value: 'DENY' }, // the same for older browsers
  { key: 'X-Content-Type-Options', value: 'nosniff' }, // do not guess content types
  // Other sites learn only our domain, not which page or filters the visitor came from
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
];

const nextConfig: NextConfig = {
  turbopack: {
    root: repoRoot,
    // The web app bundles the shared package from its source. Its build output is CommonJS (for
    // the API), which pulls in a second copy of Zod that cannot be trimmed: every language of its
    // error messages, about 40 KB after compression.
    resolveAlias: { '@courtbook/shared': '../../packages/shared/src/index.ts' },
  },
  // Both stop `next dev` from writing AGENTS.md, which would show up as an untracked file
  agentRules: false,
  experimental: { agentUpgrade: false },
  poweredByHeader: false,
  // Only the app's own pictures may be resized by our server. Photos that owners link from other
  // sites are loaded by the browser itself (see components/venue/venue-image.tsx).
  images: { localPatterns: [{ pathname: '/images/**', search: '' }] },
  async headers() {
    return [
      { source: '/:path*', headers: securityHeaders },
      // VNPay sends the customer here with a signature in the address: tell no one about it
      {
        source: '/payment/result',
        headers: [{ key: 'Referrer-Policy', value: 'no-referrer' }],
      },
    ];
  },
  // The browser calls the API on the web origin, so auth cookies are first-party (spec section 9).
  // Rewrites are fixed at build time: set API_URL before `next build`.
  async rewrites() {
    return [{ source: '/api/:path*', destination: `${apiUrl}/api/:path*` }];
  },
};

export default nextConfig;
