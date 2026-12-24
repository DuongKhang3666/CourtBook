import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseEnv } from 'node:util';
import { validateEnv } from '../../src/common/config/env';
import { testEnv } from '../helpers/app';

const valid = { ...testEnv, DATABASE_URL: 'postgresql://user:pass@localhost:5432/db' };

describe('validateEnv', () => {
  it('accepts a configuration without any VNPay variable', () => {
    const env = validateEnv(valid);

    expect(env.PORT).toBe(4000);
    expect(env.VNP_TMN_CODE).toBeUndefined();
  });

  it('treats empty VNPay variables as not set', () => {
    const env = validateEnv({ ...valid, VNP_TMN_CODE: '', VNP_PAY_URL: '' });

    expect(env.VNP_TMN_CODE).toBeUndefined();
    expect(env.VNP_PAY_URL).toBeUndefined();
  });

  it('has safe defaults for the proxy, rate limit and scheduler settings', () => {
    const env = validateEnv({ ...valid, RATE_LIMIT_ENABLED: '' });

    expect(env.TRUST_PROXY_HOPS).toBe(0);
    expect(env.RATE_LIMIT_ENABLED).toBe(true);
    expect(env.SCHEDULER_ENABLED).toBe(true);
  });

  it('reads "false" as off and rejects other words', () => {
    expect(validateEnv({ ...valid, SCHEDULER_ENABLED: 'false' }).SCHEDULER_ENABLED).toBe(false);
    expect(() => validateEnv({ ...valid, RATE_LIMIT_ENABLED: 'maybe' })).toThrow(
      /RATE_LIMIT_ENABLED: must be true or false/,
    );
  });

  it('names every missing variable', () => {
    expect(() => validateEnv({})).toThrow(
      /DATABASE_URL: is missing[\s\S]*JWT_ACCESS_SECRET: is missing[\s\S]*API_URL: is missing/,
    );
  });

  it('does not print the value of an invalid variable', () => {
    const attempt = () =>
      validateEnv({
        ...valid,
        JWT_ACCESS_SECRET: 'short-secret',
        DATABASE_URL: 'mysql://root:hunter2@host/db',
      });

    expect(attempt).toThrow(/JWT_ACCESS_SECRET: must be at least 32 characters/);
    expect(attempt).toThrow(/DATABASE_URL/);
    expect(attempt).not.toThrow(/short-secret|hunter2/);
  });
});

describe('JWT secrets', () => {
  const sample = parseEnv(readFileSync(resolve(__dirname, '../../../../.env.example'), 'utf8'));
  const samples = {
    JWT_ACCESS_SECRET: sample.JWT_ACCESS_SECRET,
    JWT_REFRESH_SECRET: sample.JWT_REFRESH_SECRET,
  };
  const own = {
    JWT_ACCESS_SECRET: 'kq3VxT0mZ8rYw2NfLh6sPd9aJc4uGb1e',
    JWT_REFRESH_SECRET: 'Wm7nQa2XcE5tRv8yUi1oPz4sDf6gHj9k',
  };
  const deployed = {
    DATABASE_URL: 'postgresql://user:pass@db.example.com/courtbook',
    WEB_ORIGIN: 'https://courtbook.example.com',
    API_URL: 'https://api.example.com',
  };

  it('accepts .env.example as it is on a developer machine', () => {
    expect(() => validateEnv(sample)).not.toThrow();
  });

  it('rejects two identical secrets', () => {
    const { JWT_ACCESS_SECRET } = own;

    expect(() =>
      validateEnv({ ...valid, JWT_ACCESS_SECRET, JWT_REFRESH_SECRET: JWT_ACCESS_SECRET }),
    ).toThrow(/JWT_REFRESH_SECRET: must be different from JWT_ACCESS_SECRET/);
  });

  it('rejects a secret made of spaces', () => {
    expect(() => validateEnv({ ...valid, JWT_ACCESS_SECRET: ' '.repeat(40) })).toThrow(
      /JWT_ACCESS_SECRET: must be at least 32 characters/,
    );
  });

  // Each row is one way of noticing that this is not a developer machine
  it.each([
    ['NODE_ENV is production', { NODE_ENV: 'production' }],
    ['the database is remote', { DATABASE_URL: deployed.DATABASE_URL }],
    ['the web origin is public', { WEB_ORIGIN: deployed.WEB_ORIGIN }],
    ['the API URL is public', { API_URL: deployed.API_URL }],
  ])('rejects the public sample values when %s', (_name, change) => {
    for (const secrets of [samples, testEnv]) {
      const attempt = () => validateEnv({ ...sample, ...secrets, ...change });

      expect(attempt).toThrow(/JWT_ACCESS_SECRET: is a public sample value/);
      expect(attempt).toThrow(/JWT_REFRESH_SECRET: is a public sample value/);
      expect(attempt).not.toThrow(new RegExp(secrets.JWT_ACCESS_SECRET!));
    }
  });

  it('accepts generated secrets in a deployment', () => {
    expect(() => validateEnv({ ...own, ...deployed, NODE_ENV: 'production' })).not.toThrow();
  });
});
