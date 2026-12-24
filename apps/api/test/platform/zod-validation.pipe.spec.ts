import { z } from 'zod';
import { AppException } from '../../src/common/errors/app.exception';
import { ZodValidationPipe } from '../../src/common/validation/zod-validation.pipe';

const pipe = new ZodValidationPipe(z.object({ name: z.string().min(1) }));

describe('ZodValidationPipe', () => {
  it('returns parsed data without unknown keys', () => {
    expect(pipe.transform({ name: 'Sân 1', extra: true })).toEqual({ name: 'Sân 1' });
  });

  it('reports the invalid fields', () => {
    expect.assertions(3);
    try {
      pipe.transform({ name: '' });
    } catch (error) {
      expect(error).toBeInstanceOf(AppException);
      expect((error as AppException).code).toBe('VALIDATION_ERROR');
      expect((error as AppException).details).toMatchObject({ fields: [{ path: 'name' }] });
    }
  });
});
