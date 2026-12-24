import { HttpStatus } from '@nestjs/common';
import { AppException } from '../../common/errors/app.exception';

/**
 * How to check ownership: put the owner in the `where`, then pass the result through this.
 *
 *   const venue = foundOrThrow(
 *     await prisma.venue.findFirst({ where: { id, ownerId: user.id } }),
 *   );
 *   // deeper tables:  court:    where: { id, venue: { ownerId: user.id } }
 *   //                 booking:  where: { id, court: { venue: { ownerId: user.id } } }
 *
 * Someone else's row answers 404, exactly like a row that does not exist, so ids cannot be probed.
 * 403 is only for a wrong role. Do not load by id and compare later: that check can be forgotten.
 */
export function foundOrThrow<T>(row: T | null): T {
  if (row === null) {
    throw new AppException(
      'NOT_FOUND',
      'Không tìm thấy nội dung bạn yêu cầu.',
      HttpStatus.NOT_FOUND,
    );
  }
  return row;
}
