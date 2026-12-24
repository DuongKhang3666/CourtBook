import type { z } from 'zod';
import { ApiError } from './error';

/** Reads a successful response and checks it against its schema from `@courtbook/shared`. */
export async function readResponse<S extends z.ZodType>(
  response: Response,
  schema: S,
): Promise<z.output<S>> {
  const parsed = schema.safeParse(await response.json().catch(() => undefined));
  if (!parsed.success) {
    throw new ApiError(
      'INVALID_RESPONSE',
      'Máy chủ trả về dữ liệu không đúng. Vui lòng thử lại.',
      response.status,
      { issues: parsed.error.issues },
    );
  }
  return parsed.data;
}
