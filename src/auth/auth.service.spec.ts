import { ForbiddenException, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { MediaService } from '../media/media.service';
import { PrismaService } from '../prisma/prisma.service';
import { UsersService } from '../users/users.service';
import { AuthService } from './auth.service';

describe('AuthService (Google Sign-In)', () => {
  const userId = '11111111-1111-4111-8111-111111111111';
  const baseUser = {
    id: userId,
    googleId: 'google-sub-123456',
    email: 'test@gmail.com',
    displayName: 'Test Photographer',
    avatarUrl: 'https://lh3.googleusercontent.com/avatar',
    driveRootFolderId: 'drive-root-folder-123',
    driveOriginalsFolderId: 'drive-originals-123',
    driveThumbnailsFolderId: 'drive-thumbs-123',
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
  };
  let usersService: {
    upsertFromGoogle: jest.Mock;
    findByIdOrThrow: jest.Mock;
    update: jest.Mock;
    toResponseDto: jest.Mock;
  };
  let mediaService: {
    ensureUserFolders: jest.Mock;
  };
  let jwtService: JwtService;
  let configService: ConfigService;
  let fetchSpy: jest.SpyInstance;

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
    };

    usersService = {
      upsertFromGoogle: jest.fn().mockResolvedValue(baseUser),
      findByIdOrThrow: jest.fn().mockResolvedValue(baseUser),
      update: jest.fn().mockResolvedValue(baseUser),
      toResponseDto: jest.fn((u: typeof baseUser) => ({
        id: u.id,
        googleId: u.googleId,
        email: u.email,
        displayName: u.displayName,
        avatarUrl: u.avatarUrl,
        driveRootFolderId: u.driveRootFolderId,
        driveOriginalsFolderId: u.driveOriginalsFolderId,
        driveThumbnailsFolderId: u.driveThumbnailsFolderId,
        storageUsedBytes: Number(u.storageUsedBytes),
        createdAt: u.createdAt,
        updatedAt: u.updatedAt,
      })),
    };

    mediaService = {
      ensureUserFolders: jest.fn().mockResolvedValue({
        rootFolderId: baseUser.driveRootFolderId,
        originalsFolderId: baseUser.driveOriginalsFolderId,
        thumbnailsFolderId: baseUser.driveThumbnailsFolderId,
      }),
    };

    jwtService = new JwtService({});
    configService = new ConfigService({
      jwt: {
        accessSecret: 'test-access-secret-value-at-least-32-chars',
        refreshSecret: 'test-refresh-secret-value-at-least-32-chars',
        accessExpiresIn: '15m',
        refreshExpiresIn: '30d',
      },
      google: {
        oauthClientId: 'test-client-id.apps.googleusercontent.com',
        pickerAppId: '379648455989',
        driveRootFolderName: 'NC41 Lab',
        scopes: [
          'openid',
          'email',
          'profile',
          'https://www.googleapis.com/auth/drive.file',
        ],
      },
    });

    service = new AuthService(
      prisma as unknown as PrismaService,
      usersService as unknown as UsersService,
      mediaService as unknown as MediaService,
      jwtService,
      configService,
    );

    fetchSpy = jest.spyOn(globalThis, 'fetch');
  });

  afterEach(() => {
    fetchSpy.mockRestore();
  });

  it('rejects Google token missing drive.file scope', async () => {
    fetchSpy.mockResolvedValueOnce({
      ok: true,
      json: () =>
        Promise.resolve({
          aud: 'test-client-id.apps.googleusercontent.com',
          scope: 'openid email profile',
        }),
    } as Response);

    await expect(
      service.signInWithGoogle({
        googleAccessToken: 'ya29.valid_google_token_without_drive_scope',
      }),
    ).rejects.toThrow(ForbiddenException);
  });

  it('signs in with Google, links Drive folders, and revokes all tokens on refresh reuse', async () => {
    fetchSpy
      .mockResolvedValueOnce({
        ok: true,
        json: () =>
          Promise.resolve({
            aud: 'test-client-id.apps.googleusercontent.com',
            scope:
              'openid email profile https://www.googleapis.com/auth/drive.file',
          }),
      } as Response)
      .mockResolvedValueOnce({
        ok: true,
        json: () =>
          Promise.resolve({
            sub: baseUser.googleId,
            email: baseUser.email,
            email_verified: true,
            name: baseUser.displayName,
            picture: baseUser.avatarUrl,
          }),
      } as Response);

    const authResult = await service.signInWithGoogle({
      googleAccessToken: 'ya29.valid_google_token_with_drive_scope',
    });

    expect(mediaService.ensureUserFolders).toHaveBeenCalledWith(
      userId,
      'ya29.valid_google_token_with_drive_scope',
    );
    expect(authResult.user.driveRootFolderId).toBe(baseUser.driveRootFolderId);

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

    await expect(service.refresh(authResult.refreshToken)).rejects.toThrow(
      UnauthorizedException,
    );

    expect(prisma.refreshToken.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { userId, revokedAt: null },
      }),
    );
  });
});
