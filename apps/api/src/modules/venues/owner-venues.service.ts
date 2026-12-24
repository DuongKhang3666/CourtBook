import {
  type CreateVenueRequest,
  type OwnerVenue,
  type OwnerVenueListResponse,
  type UpdateVenueRequest,
} from '@courtbook/shared';
import { HttpStatus, Injectable } from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { AppException } from '../../common/errors/app.exception';
import { PrismaService } from '../../common/prisma/prisma.service';
import { Prisma } from '../../generated/prisma/client';
import { foundOrThrow } from '../auth/ownership';
import { freeSlug, slugify } from './slug';
import { ownerVenueInclude, toOwnerVenue } from './venue.mapper';

const SLUG_ATTEMPTS = 5;

const toImageRows = (urls: string[]) => urls.map((url, sortOrder) => ({ url, sortOrder }));

@Injectable()
export class OwnerVenuesService {
  constructor(private readonly prisma: PrismaService) {}

  async list(ownerId: string): Promise<OwnerVenueListResponse> {
    const items = await this.prisma.venue.findMany({
      where: { ownerId },
      orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
    });
    return { items };
  }

  async detail(ownerId: string, id: string): Promise<OwnerVenue> {
    const venue = foundOrThrow(
      await this.prisma.venue.findFirst({ where: { id, ownerId }, include: ownerVenueInclude }),
    );
    return toOwnerVenue(venue);
  }

  /**
   * The unique index on `slug` has the last word: when two requests pick the same slug at once,
   * one insert fails and tries the next slug.
   */
  async create(ownerId: string, body: CreateVenueRequest): Promise<OwnerVenue> {
    const { imageUrls = [], ...fields } = body;
    const base = slugify(fields.name);

    for (let attempt = 1; ; attempt++) {
      const rows = await this.prisma.venue.findMany({
        where: { slug: { startsWith: base } },
        select: { slug: true },
      });
      let slug = freeSlug(
        base,
        rows.map((row) => row.slug),
      );
      // Many requests with one name keep picking the same number, a random suffix ends that
      if (attempt > 2) slug = `${base}-${randomBytes(3).toString('hex')}`;

      try {
        const venue = await this.prisma.venue.create({
          data: { ...fields, ownerId, slug, images: { create: toImageRows(imageUrls) } },
          include: ownerVenueInclude,
        });
        return toOwnerVenue(venue);
      } catch (error) {
        const slugTaken =
          error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';
        if (!slugTaken || attempt === SLUG_ATTEMPTS) throw error;
      }
    }
  }

  /** The slug stays as it is when the name changes, so old links keep working. */
  async update(ownerId: string, id: string, body: UpdateVenueRequest): Promise<OwnerVenue> {
    const { imageUrls, ...fields } = body;

    return this.prisma.$transaction(async (tx) => {
      // Holds back an admin decision or another edit until this one is saved, so the status and
      // the opening hours read below cannot change under our feet
      await tx.$queryRaw`
        SELECT id FROM venues WHERE id = ${id}::uuid AND owner_id = ${ownerId}::uuid
        FOR NO KEY UPDATE`;
      const saved = foundOrThrow(await tx.venue.findFirst({ where: { id, ownerId } }));

      const openMinute = fields.openMinute ?? saved.openMinute;
      const closeMinute = fields.closeMinute ?? saved.closeMinute;
      if (openMinute >= closeMinute) throw openingHoursError(fields.closeMinute);

      const venue = await tx.venue.update({
        where: { id },
        data: {
          ...fields,
          // Saving any field of a rejected venue submits it again, an empty body does not. Values
          // are not compared: after fixing courts or prices, saving the form is how to resubmit.
          ...(saved.status === 'REJECTED' &&
            Object.keys(body).length > 0 && {
              status: 'PENDING_APPROVAL',
              rejectionReason: null,
            }),
          ...(imageUrls && { images: { deleteMany: {}, create: toImageRows(imageUrls) } }),
        },
        include: ownerVenueInclude,
      });
      return toOwnerVenue(venue);
    });
  }
}

/** Same shape as the errors of ZodValidationPipe, on the field the owner has just sent. */
function openingHoursError(sentCloseMinute: number | undefined) {
  return new AppException(
    'VALIDATION_ERROR',
    'Dữ liệu chưa hợp lệ. Vui lòng kiểm tra lại.',
    HttpStatus.BAD_REQUEST,
    {
      fields: [
        {
          path: sentCloseMinute === undefined ? 'openMinute' : 'closeMinute',
          message: 'Giờ đóng cửa phải sau giờ mở cửa.',
        },
      ],
    },
  );
}
