import type { CreateCourtRequest, OwnerCourt, UpdateCourtRequest } from '@courtbook/shared';
import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../common/prisma/prisma.service';
import { foundOrThrow } from '../auth/ownership';
import { priceRuleSelect, toOwnerCourt } from './court.mapper';

@Injectable()
export class OwnerCourtsService {
  constructor(private readonly prisma: PrismaService) {}

  async create(ownerId: string, venueId: string, body: CreateCourtRequest): Promise<OwnerCourt> {
    foundOrThrow(
      await this.prisma.venue.findFirst({ where: { id: venueId, ownerId }, select: { id: true } }),
    );
    const court = await this.prisma.court.create({ data: { venueId, ...body } });
    return toOwnerCourt({ ...court, priceRules: [] });
  }

  async update(ownerId: string, courtId: string, body: UpdateCourtRequest): Promise<OwnerCourt> {
    // A court never moves to another owner, so checking first and updating after is safe
    foundOrThrow(
      await this.prisma.court.findFirst({
        where: { id: courtId, venue: { ownerId } },
        select: { id: true },
      }),
    );
    const court = await this.prisma.court.update({
      where: { id: courtId },
      data: body,
      include: { priceRules: { select: priceRuleSelect } },
    });
    return toOwnerCourt(court);
  }
}
