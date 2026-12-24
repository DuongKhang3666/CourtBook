import { HttpStatus, PipeTransform } from '@nestjs/common';
import type { z } from 'zod';
import { AppException } from '../errors/app.exception';

/** Usage: `@Body(new ZodValidationPipe(schema)) body: z.infer<typeof schema>` */
export class ZodValidationPipe<T extends z.ZodType> implements PipeTransform<unknown, z.infer<T>> {
  constructor(private readonly schema: T) {}

  transform(value: unknown): z.infer<T> {
    const result = this.schema.safeParse(value);
    if (result.success) return result.data;

    throw new AppException(
      'VALIDATION_ERROR',
      'Dữ liệu chưa hợp lệ. Vui lòng kiểm tra lại.',
      HttpStatus.BAD_REQUEST,
      {
        fields: result.error.issues.map((issue) => ({
          path: issue.path.join('.'),
          message: issue.message,
        })),
      },
    );
  }
}
