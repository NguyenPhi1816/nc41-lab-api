import { ConflictException, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcryptjs';
import { PrismaService } from '../prisma/prisma.service';
import { UsersService } from '../users/users.service';
import { AuthService } from './auth.service';

describe('AuthService', () => {
  const userId = '11111111-1111-4111-8111-111111111111';
  const baseUser = {
    id: userId,
    email: 'test@nc41lab.com',
    passwordHash: bcrypt.hashSync('Password123!', 4),
    displayName: 'Test User',
    avatarUrl: null,
    storageQuotaBytes: 524_288_000n,
    storageUsedBytes: 0n,
    createdAt: new Date(),
    updatedAt: new Date(),
  };

  let service: AuthService;
  let prisma: {
    $transaction: jest.Mock;
    refreshToken: {
      create: jest.Mock;
      findUnique: jest.Mock;
      update: jest.Mock;
      updateMany: jest.Mock;
    };
    user: {
      update: jest.Mock;
    };
  };
  let usersService: {
    findByEmail: jest.Mock;
    findByIdOrThrow: jest.Mock;
    create: jest.Mock;
    toResponseDto: jest.Mock;
  };
  let jwtService: JwtService;
  let configService: ConfigService;

  beforeEach(() => {
    prisma = {
      $transaction: jest.fn(
        async (fn: (tx: typeof prisma) => Promise<unknown>) => fn(prisma),
      ),
      refreshToken: {
        create: jest.fn().mockResolvedValue({}),
        findUnique: jest.fn(),
        update: jest.fn().mockResolvedValue({}),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      user: {
        update: jest.fn(),
      },
    };

    usersService = {
      findByEmail: jest.fn(),
      findByIdOrThrow: jest.fn(),
      create: jest.fn(),
      toResponseDto: jest.fn((u: typeof baseUser) => ({
        id: u.id,
        email: u.email,
        displayName: u.displayName,
        avatarUrl: u.avatarUrl,
        storageQuotaBytes: Number(u.storageQuotaBytes),
        storageUsedBytes: Number(u.storageUsedBytes),
        createdAt: u.createdAt,
        updatedAt: u.updatedAt,
      })),
    };

    jwtService = new JwtService({});
    configService = new ConfigService({
      jwt: {
        accessSecret: 'test-access-secret-value-at-least-32-chars',
        refreshSecret: 'test-refresh-secret-value-at-least-32-chars',
        accessExpiresIn: '15m',
        refreshExpiresIn: '30d',
      },
    });

    service = new AuthService(
      prisma as unknown as PrismaService,
      usersService as unknown as UsersService,
      jwtService,
      configService,
    );
  });

  it('rejects duplicate email on register', async () => {
    usersService.findByEmail.mockResolvedValue(baseUser);

    await expect(
      service.register({
        email: baseUser.email,
        password: 'Password123!',
        displayName: 'Duplicate',
      }),
    ).rejects.toThrow(ConflictException);
  });

  it('revokes all active tokens when a revoked refresh token is reused', async () => {
    usersService.findByEmail.mockResolvedValue(baseUser);
    const loginResult = await service.login({
      email: baseUser.email,
      password: 'Password123!',
    });

    const createdArgs = prisma.refreshToken.create.mock.calls[0] as [
      { data: { id: string; tokenHash: string; expiresAt: Date } },
    ];
    const createdToken = createdArgs[0].data;

    prisma.refreshToken.findUnique.mockResolvedValue({
      id: createdToken.id,
      userId,
      tokenHash: createdToken.tokenHash,
      expiresAt: createdToken.expiresAt,
      revokedAt: new Date(),
      user: baseUser,
    });

    await expect(service.refresh(loginResult.refreshToken)).rejects.toThrow(
      UnauthorizedException,
    );

    expect(prisma.refreshToken.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { userId, revokedAt: null },
      }),
    );
  });
});
