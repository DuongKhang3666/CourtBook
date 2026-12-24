import {
  BUSINESS_ERROR_MESSAGES,
  type AdminVenue,
  type AdminVenueListQuery,
  type AdminVenueListResponse,
} from '@courtbook/shared';
import { HttpStatus, Injectable } from '@nestjs/common';
import { AppException } from '../../common/errors/app.exception';
import { PrismaService } from '../../common/prisma/prisma.service';
import type { Prisma } from '../../generated/prisma/client';
import { foundOrThrow } from '../auth/ownership';
import { ownerVenueInclude, toOwnerVenue } from '../venues/venue.mapper';

// What the owner sees of the venue, plus who the owner is
const adminVenueInclude = {
  ...ownerVenueInclude,
  // Listed one by one: the password hash must never be loaded here
  owner: { select: { id: true, fullName: true, email: true, phone: true } },
} satisfies Prisma.VenueInclude;

type AdminVenueRow = Prisma.VenueGetPayload<{ include: typeof adminVenueInclude }>;

const toAdminVenue = (venue: AdminVenueRow): AdminVenue => ({
  ...toOwnerVenue(venue),
  createdAt: venue.createdAt.toISOString(),
  owner: venue.owner,
});

@Injectable()
export class AdminVenuesService {
  constructor(private readonly prisma: PrismaService) {}

  /** Oldest first, so the venue that has waited longest is at the top. */
  async list({ status, page, limit }: AdminVenueListQuery): Promise<AdminVenueListResponse> {
    const where = { status };
    const [rows, total] = await Promise.all([
      this.prisma.venue.findMany({
        where,
        include: adminVenueInclude,
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        skip: Math.min((page - 1) * limit, Number.MAX_SAFE_INTEGER),
        take: limit,
      }),
      this.prisma.venue.count({ where }),
    ]);
    return { items: rows.map(toAdminVenue), page, limit, total };
  }

  async detail(id: string): Promise<AdminVenue> {
    return toAdminVenue(await this.load(id));
  }

  private async load(id: string): Promise<AdminVenueRow> {
    return foundOrThrow(
      await this.prisma.venue.findUnique({ where: { id }, include: adminVenueInclude }),
    );
  }

  approve(id: string): Promise<AdminVenue> {
    return this.decide(id, { status: 'ACTIVE', rejectionReason: null });
  }

  reject(id: string, reason: string): Promise<AdminVenue> {
    return this.decide(id, { status: 'REJECTED', rejectionReason: reason });
  }

  private async decide(id: string, data: Prisma.VenueUpdateManyMutationInput): Promise<AdminVenue> {
    // The status is part of the WHERE, so checking and changing are one step: of two admins
    // clicking at once, only the first one finds the venue still pending
    const { count } = await this.prisma.venue.updateMany({
      where: { id, status: 'PENDING_APPROVAL' },
      data,
    });
    const venue = await this.load(id);
    if (count === 0) {
      throw new AppException(
        'INVALID_STATUS',
        BUSINESS_ERROR_MESSAGES.INVALID_STATUS,
        HttpStatus.CONFLICT,
      );
    }
    return toAdminVenue(venue);
  }
}
