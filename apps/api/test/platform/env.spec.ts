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
