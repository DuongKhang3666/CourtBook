import { z } from 'zod';

const secret = z.string().min(32, 'must be at least 32 characters');
// An empty line in .env (VNP_TMN_CODE=) means "not set"
const optional = <T extends z.ZodType>(schema: T) =>
  z.preprocess((value) => (value === '' ? undefined : value), schema.optional());

// On unless explicitly set to false
const flag = z.preprocess(
  (value) => (value === '' ? undefined : value),
  z.stringbool({ error: 'must be true or false' }).default(true),
);

const envSchema = z.object({
  DATABASE_URL: z.url({
    protocol: /^postgres(ql)?$/,
    error: 'must be a postgresql:// connection string',
  }),
  JWT_ACCESS_SECRET: secret,
  JWT_REFRESH_SECRET: secret,
  WEB_ORIGIN: z.url({ protocol: /^https?$/, error: 'must be an http(s) URL' }),
  API_URL: z.url({ protocol: /^https?$/, error: 'must be an http(s) URL' }),
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  // Number of reverse proxies in front of the API, used to find the real client IP
  TRUST_PROXY_HOPS: z.coerce.number().int().min(0).max(10).default(0),
  RATE_LIMIT_ENABLED: flag,
  SCHEDULER_ENABLED: flag,
  // Required from milestone 6 on
  VNP_TMN_CODE: optional(z.string()),
  VNP_HASH_SECRET: optional(z.string()),
  VNP_PAY_URL: optional(z.url()),
  VNP_RETURN_URL: optional(z.url()),
});

export type Env = z.infer<typeof envSchema>;

/** Injection token: `@Inject(ENV) env: Env` */
export const ENV = Symbol('ENV');

export function validateEnv(source: Record<string, string | undefined>): Env {
  const result = envSchema.safeParse(source);
  if (result.success) return result.data;

  // Only names and reasons are reported. Values may be secrets and must not reach the logs.
  const problems = result.error.issues.map((issue) => {
    const name = issue.path.join('.');
    return `  - ${name}: ${source[name] ? issue.message : 'is missing'}`;
  });
  throw new Error(`Invalid environment variables:\n${problems.join('\n')}`);
}
