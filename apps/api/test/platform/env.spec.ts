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
