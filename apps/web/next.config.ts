import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import type { NextConfig } from 'next';

// Next.js only reads .env files inside apps/web; this project keeps one .env at the repository root
const repoRoot = resolve(process.cwd(), '../..');
const envFile = resolve(repoRoot, '.env');
if (existsSync(envFile)) process.loadEnvFile(envFile);

const apiUrl = process.env.API_URL ?? 'http://localhost:4000';

const nextConfig: NextConfig = {
  turbopack: { root: repoRoot },
  // Both stop `next dev` from writing AGENTS.md, which would show up as an untracked file
  agentRules: false,
  experimental: { agentUpgrade: false },
  // The browser calls the API on the web origin, so auth cookies are first-party (spec section 9).
  // Rewrites are fixed at build time: set API_URL before `next build`.
  async rewrites() {
    return [{ source: '/api/:path*', destination: `${apiUrl}/api/:path*` }];
  },
};

export default nextConfig;
