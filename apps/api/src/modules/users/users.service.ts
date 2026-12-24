import { BUSINESS_ERROR_MESSAGES, type RegisterRequest, type User } from '@courtbook/shared';
import { HttpStatus, Injectable } from '@nestjs/common';
import { AppException } from '../../common/errors/app.exception';
import { PrismaService } from '../../common/prisma/prisma.service';
import { Prisma } from '../../generated/prisma/client';

// Listing the columns means a query returns the password hash only when it asks for it
const USER_FIELDS = {
  id: true,
  email: true,
  fullName: true,
  phone: true,
  role: true,
} satisfies Prisma.UserSelect;

export type Account = { user: User; isActive: boolean };
type NewUser = Omit<RegisterRequest, 'password'> & { passwordHash: string };

@Injectable()
export class UsersService {
  constructor(private readonly prisma: PrismaService) {}

  /** Does not look the email up first: two sign-ups at once would both find it free. */
  async create({ email, passwordHash, fullName, phone, role }: NewUser): Promise<User> {
    try {
      return await this.prisma.user.create({
        data: { email, passwordHash, fullName, phone, role },
        select: USER_FIELDS,
      });
    } catch (error) {
      // P2002 is a broken unique constraint, and email is the only one a new user can break
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new AppException(
          'EMAIL_TAKEN',
          BUSINESS_ERROR_MESSAGES.EMAIL_TAKEN,
          HttpStatus.CONFLICT,
        );
      }
      throw error;
    }
  }

  /** Pass `db` to read inside a transaction. */
  async findAccount(
    id: string,
    db: Prisma.TransactionClient = this.prisma,
  ): Promise<Account | null> {
    const row = await db.user.findUnique({
      where: { id },
      select: { ...USER_FIELDS, isActive: true },
    });
    if (!row) return null;
    const { isActive, ...user } = row;
    return { user, isActive };
  }

  /** Only for checking a password at login. */
  async findCredentials(email: string): Promise<(Account & { passwordHash: string }) | null> {
    const row = await this.prisma.user.findUnique({
      where: { email },
      select: { ...USER_FIELDS, isActive: true, passwordHash: true },
    });
    if (!row) return null;
    const { isActive, passwordHash, ...user } = row;
    return { user, isActive, passwordHash };
  }
}
