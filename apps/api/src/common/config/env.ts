import { z } from 'zod';

const secret = z
  .string()
  .refine((value) => value.trim().length >= 32, 'must be at least 32 characters, not only spaces');
// An empty line in .env (VNP_TMN_CODE=) means "not set"
const optional = <T extends z.ZodType>(schema: T) =>
  z.preprocess((value) => (value === '' ? undefined : value), schema.optional());

// On unless explicitly set to false
const flag = z.preprocess(
  (value) => (value === '' ? undefined : value),
  z.stringbool({ error: 'must be true or false' }).default(true),
);

// Secrets that are in this public repository (.env.example and the test helper)
const PUBLIC_SECRETS = new Set([
  'local-only-access-secret-change-me-please',
  'local-only-refresh-secret-change-me-please',
  'test-access-secret-0123456789-abcdef',
  'test-refresh-secret-0123456789-abcdef',
]);
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

const variables = z.object({
  // Optional on purpose: forgetting it must not make the checks below any weaker
  NODE_ENV: z.string().optional(),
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

/**
 * A developer machine is recognised by what the API is connected to, not by a variable that has
 * to be remembered: database, web app and API are all on localhost. A deployment cannot work that
 * way. `NODE_ENV=production` also counts as deployed.
 */
function isLocal(env: z.infer<typeof variables>) {
  return (
    env.NODE_ENV !== 'production' &&
    [env.DATABASE_URL, env.WEB_ORIGIN, env.API_URL].every((url) =>
      LOCAL_HOSTS.has(new URL(url).hostname.toLowerCase()),
    )
  );
}

const envSchema = variables.superRefine((env, context) => {
  const reject = (name: string, message: string) =>
    context.addIssue({ code: 'custom', path: [name], message });

  if (env.JWT_ACCESS_SECRET.trim() === env.JWT_REFRESH_SECRET.trim()) {
    reject('JWT_REFRESH_SECRET', 'must be different from JWT_ACCESS_SECRET');
  }
  if (isLocal(env)) return;

  for (const name of ['JWT_ACCESS_SECRET', 'JWT_REFRESH_SECRET'] as const) {
    if (PUBLIC_SECRETS.has(env[name].trim())) {
      reject(
        name,
        'is a public sample value, accepted only on a developer machine. ' +
          'Generate your own (see .env.example)',
      );
    }
  }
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
