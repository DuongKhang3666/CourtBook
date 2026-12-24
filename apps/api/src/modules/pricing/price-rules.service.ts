import type { OwnerCourt, ReplacePriceRulesRequest } from '@courtbook/shared';
import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../common/prisma/prisma.service';
import { foundOrThrow } from '../auth/ownership';
import { priceRuleSelect, toOwnerCourt } from '../courts/court.mapper';

@Injectable()
export class PriceRulesService {
  constructor(private readonly prisma: PrismaService) {}

  /** Bookings keep the amounts copied into them, so this never changes an existing booking. */
  async replace(
    ownerId: string,
    courtId: string,
    { rules }: ReplacePriceRulesRequest,
  ): Promise<OwnerCourt> {
    return this.prisma.$transaction(async (tx) => {
      foundOrThrow(
        await tx.court.findFirst({
          where: { id: courtId, venue: { ownerId } },
          select: { id: true },
        }),
      );
      // Two saves at once would both delete and then insert overlapping rules. The lock makes
      // the second one wait for the first.
      await tx.$queryRaw`SELECT id FROM courts WHERE id = ${courtId}::uuid FOR NO KEY UPDATE`;
      await tx.priceRule.deleteMany({ where: { courtId } });
      await tx.priceRule.createMany({ data: rules.map((rule) => ({ courtId, ...rule })) });

      const court = await tx.court.findUniqueOrThrow({
        where: { id: courtId },
        include: { priceRules: { select: priceRuleSelect } },
      });
      return toOwnerCourt(court);
    });
  }
}
