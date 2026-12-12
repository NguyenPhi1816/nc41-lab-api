import {
  BadRequestException,
  NotFoundException,
  PayloadTooLargeException,
} from '@nestjs/common';
import { FilmStockId, PhotoSource } from '@prisma/client';
import { MediaService } from '../media/media.service';
import { PrismaService } from '../prisma/prisma.service';
import { PhotosService } from './photos.service';

describe('PhotosService', () => {
  const userId = '11111111-1111-4111-8111-111111111111';
  const photoId = '22222222-2222-4222-8222-222222222222';

  let service: PhotosService;
  let prisma: {
    $transaction: jest.Mock;
    photoEdit: {
      findFirst: jest.Mock;
      findMany: jest.Mock;
      count: jest.Mock;
      create: jest.Mock;
      update: jest.Mock;
      delete: jest.Mock;
      deleteMany: jest.Mock;
    };
    customRecipe: {
      findFirst: jest.Mock;
    };
    user: {
      findUnique: jest.Mock;
      update: jest.Mock;
    };
  };
  let mediaService: {
    deleteAsset: jest.Mock;
    deleteAssets: jest.Mock;
  };

  beforeEach(() => {
    prisma = {
      $transaction: jest.fn(),
      photoEdit: {
        findFirst: jest.fn(),
        findMany: jest.fn(),
        count: jest.fn(),
        create: jest.fn(),
        update: jest.fn(),
        delete: jest.fn(),
        deleteMany: jest.fn(),
      },
      customRecipe: {
        findFirst: jest.fn(),
      },
      user: {
        findUnique: jest.fn(),
        update: jest.fn(),
      },
    };

    mediaService = {
      deleteAsset: jest.fn().mockResolvedValue(undefined),
      deleteAssets: jest.fn().mockResolvedValue(undefined),
    };

    service = new PhotosService(
      prisma as unknown as PrismaService,
      mediaService as unknown as MediaService,
    );
  });

  it('rejects originalPublicId outside the authenticated user folder', async () => {
    await expect(
      service.create(userId, {
        displayName: 'DSCF0001.RAF',
        filmStock: FilmStockId.CLASSIC_CHROME,
        params: { clarity: 0 },
        originalPublicId: 'nc41-lab/other-user/originals/stolen',
        originalUrl: 'https://res.cloudinary.com/demo/raw/upload/stolen.raf',
        originalResourceType: 'raw',
        originalSizeBytes: 1000,
      }),
    ).rejects.toThrow(BadRequestException);
  });

  it('throws 413 when upload exceeds user storage quota', async () => {
    prisma.$transaction.mockImplementation(
      async (fn: (tx: typeof prisma) => Promise<unknown>) => fn(prisma),
    );
    prisma.user.findUnique.mockResolvedValue({
      id: userId,
      storageQuotaBytes: 1_000n,
      storageUsedBytes: 800n,
    });

    await expect(
      service.create(userId, {
        displayName: 'DSCF0001.RAF',
        filmStock: FilmStockId.CLASSIC_NEG,
        params: { exposure: 0.3 },
        originalPublicId: `nc41-lab/${userId}/originals/dscf0001`,
        originalUrl: 'https://res.cloudinary.com/demo/raw/upload/dscf0001.raf',
        originalResourceType: 'raw',
        originalSizeBytes: 500,
      }),
    ).rejects.toThrow(PayloadTooLargeException);
  });

  it('deletes old thumbnail on Cloudinary when thumbnail is replaced', async () => {
    const existing = {
      id: photoId,
      userId,
      displayName: 'Street.JPG',
      exifSummary: '35mm',
      megapixelsText: '26 MP',
      filmStock: FilmStockId.PROVIA,
      params: { clarity: 1 },
      activeRecipeId: null,
      source: PhotoSource.IMPORTED,
      originalPublicId: `nc41-lab/${userId}/originals/street`,
      originalUrl: 'https://res.cloudinary.com/demo/image/upload/street.jpg',
      originalResourceType: 'image',
      originalSizeBytes: 500_000n,
      thumbnailPublicId: `nc41-lab/${userId}/thumbnails/old_thumb`,
      thumbnailUrl: 'https://res.cloudinary.com/demo/image/upload/old_thumb.jpg',
      thumbnailSizeBytes: 50_000n,
      createdAt: new Date(),
      updatedAt: new Date(),
    };

    prisma.photoEdit.findFirst.mockResolvedValue(existing);
    prisma.$transaction.mockImplementation(
      async (fn: (tx: typeof prisma) => Promise<unknown>) => fn(prisma),
    );
    prisma.photoEdit.update.mockResolvedValue({
      ...existing,
      thumbnailPublicId: `nc41-lab/${userId}/thumbnails/new_thumb`,
      thumbnailUrl: 'https://res.cloudinary.com/demo/image/upload/new_thumb.jpg',
    });

    const updated = await service.update(userId, photoId, {
      thumbnailPublicId: `nc41-lab/${userId}/thumbnails/new_thumb`,
      thumbnailUrl: 'https://res.cloudinary.com/demo/image/upload/new_thumb.jpg',
    });

    expect(updated.thumbnailPublicId).toBe(
      `nc41-lab/${userId}/thumbnails/new_thumb`,
    );
    expect(mediaService.deleteAsset).toHaveBeenCalledWith(
      `nc41-lab/${userId}/thumbnails/old_thumb`,
      'image',
    );
  });

  it('returns 404 when accessing another user photo', async () => {
    prisma.photoEdit.findFirst.mockResolvedValue(null);

    await expect(service.findOne(userId, photoId)).rejects.toThrow(
      NotFoundException,
    );
  });
});
