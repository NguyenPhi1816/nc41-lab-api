import {
  BadRequestException,
  NotFoundException,
  ValidationPipe,
} from '@nestjs/common';
import { FilmStockId, PhotoSource } from '@prisma/client';
import { MediaService } from '../media/media.service';
import { PrismaService } from '../prisma/prisma.service';
import { CreatePhotoDto } from './dto/create-photo.dto';
import { PhotosService } from './photos.service';

describe('PhotosService (Google Drive)', () => {
  const userId = '11111111-1111-4111-8111-111111111111';
  const photoId = '22222222-2222-4222-8222-222222222222';
  const googleAccessToken = 'ya29.test_google_drive_access_token';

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
    verifyOwnedDriveFile: jest.Mock;
    deleteDriveFile: jest.Mock;
    deleteDriveFiles: jest.Mock;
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
      verifyOwnedDriveFile: jest
        .fn()
        .mockResolvedValue({ id: 'file_1234567890' }),
      deleteDriveFile: jest.fn().mockResolvedValue(undefined),
      deleteDriveFiles: jest.fn().mockResolvedValue(undefined),
    };

    service = new PhotosService(
      prisma as unknown as PrismaService,
      mediaService as unknown as MediaService,
    );
  });

  it('rejects unsupported non-RAW/non-JPEG files on create', async () => {
    await expect(
      service.create(userId, {
        displayName: 'Street.PNG',
        filmStock: FilmStockId.CLASSIC_CHROME,
        params: { clarity: 0 },
        originalDriveFileId: '1ValidDriveFileId123456789',
        originalFileName: 'Street.PNG',
        originalMimeType: 'image/png',
        originalSizeBytes: 1000,
      }),
    ).rejects.toThrow(BadRequestException);
  });

  it('allows .JPG files on create', async () => {
    const createdEntity = {
      id: photoId,
      userId,
      displayName: 'Street.JPG',
      exifSummary: '',
      megapixelsText: '',
      filmStock: FilmStockId.CLASSIC_CHROME,
      params: { clarity: 0 },
      activeRecipeId: null,
      source: PhotoSource.IMPORTED,
      originalDriveFileId: '1ValidDriveFileId123456789',
      originalFileName: 'Street.JPG',
      originalMimeType: 'image/jpeg',
      originalSizeBytes: 1000n,
      thumbnailDriveFileId: null,
      thumbnailMimeType: null,
      thumbnailSizeBytes: 0n,
      retouchDriveFileId: null,
      retouchMimeType: null,
      retouchSizeBytes: 0n,
      subjectMaskDriveFileId: null,
      subjectMaskMimeType: null,
      subjectMaskSizeBytes: 0n,
      editHistory: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    };

    prisma.$transaction.mockImplementation(
      async (fn: (tx: typeof prisma) => Promise<unknown>) => fn(prisma),
    );
    prisma.photoEdit.create.mockResolvedValue(createdEntity);
    prisma.user.update.mockResolvedValue({ id: userId });

    const result = await service.create(userId, {
      displayName: 'Street.JPG',
      filmStock: FilmStockId.CLASSIC_CHROME,
      params: { clarity: 0 },
      originalDriveFileId: '1ValidDriveFileId123456789',
      originalFileName: 'Street.JPG',
      originalMimeType: 'image/jpeg',
      originalSizeBytes: 1000,
    });

    expect(result.originalFileName).toBe('Street.JPG');
    expect(result.originalMimeType).toBe('image/jpeg');
  });

  it('rejects malformed Google Drive file ID on create', async () => {
    await expect(
      service.create(userId, {
        displayName: 'DSCF0001.RAF',
        filmStock: FilmStockId.CLASSIC_CHROME,
        params: { clarity: 0 },
        originalDriveFileId: '../invalid/path',
        originalFileName: 'DSCF0001.RAF',
        originalMimeType: 'image/x-fuji-raf',
        originalSizeBytes: 1000,
      }),
    ).rejects.toThrow(BadRequestException);
  });

  it('requires explicit confirmation before deleting a photo from Google Drive', async () => {
    await expect(
      service.remove(userId, photoId, googleAccessToken, false),
    ).rejects.toThrow(BadRequestException);
  });

  it('deletes old Drive thumbnail automatically when replaced without confirmReplaceThumbnail', async () => {
    const existing = {
      id: photoId,
      userId,
      displayName: 'Street.RAF',
      exifSummary: '35mm',
      megapixelsText: '26 MP',
      filmStock: FilmStockId.PROVIA,
      params: { clarity: 1 },
      activeRecipeId: null,
      source: PhotoSource.IMPORTED,
      originalDriveFileId: '1OriginalDriveFileId12345',
      originalFileName: 'Street.RAF',
      originalMimeType: 'image/x-fuji-raf',
      originalSizeBytes: 500_000n,
      thumbnailDriveFileId: '1OldThumbDriveFileId12345',
      thumbnailMimeType: 'image/jpeg',
      thumbnailSizeBytes: 50_000n,
      retouchDriveFileId: null,
      retouchMimeType: null,
      retouchSizeBytes: 0n,
      subjectMaskDriveFileId: null,
      subjectMaskMimeType: null,
      subjectMaskSizeBytes: 0n,
      editHistory: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    };

    prisma.photoEdit.findFirst.mockResolvedValue(existing);
    prisma.$transaction.mockImplementation(
      async (fn: (tx: typeof prisma) => Promise<unknown>) => fn(prisma),
    );
    prisma.photoEdit.update.mockResolvedValue({
      ...existing,
      thumbnailDriveFileId: '1NewThumbDriveFileId67890',
    });

    const updated = await service.update(
      userId,
      photoId,
      {
        thumbnailDriveFileId: '1NewThumbDriveFileId67890',
      },
      googleAccessToken,
    );

    expect(updated.thumbnailDriveFileId).toBe('1NewThumbDriveFileId67890');
    expect(mediaService.deleteDriveFile).toHaveBeenCalledWith(
      '1OldThumbDriveFileId12345',
      googleAccessToken,
    );
  });

  it('replaces and deletes old Drive retouch layer PNG when updated', async () => {
    const existing = {
      id: photoId,
      userId,
      displayName: 'Street.RAF',
      exifSummary: '35mm',
      megapixelsText: '26 MP',
      filmStock: FilmStockId.PROVIA,
      params: { clarity: 1 },
      activeRecipeId: null,
      source: PhotoSource.IMPORTED,
      originalDriveFileId: '1OriginalDriveFileId12345',
      originalFileName: 'Street.RAF',
      originalMimeType: 'image/x-fuji-raf',
      originalSizeBytes: 500_000n,
      thumbnailDriveFileId: null,
      thumbnailMimeType: null,
      thumbnailSizeBytes: 0n,
      retouchDriveFileId: '1OldRetouchDriveFileId123',
      retouchMimeType: 'image/png',
      retouchSizeBytes: 120_000n,
      subjectMaskDriveFileId: null,
      subjectMaskMimeType: null,
      subjectMaskSizeBytes: 0n,
      editHistory: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    };

    prisma.photoEdit.findFirst.mockResolvedValue(existing);
    prisma.user.findUnique.mockResolvedValue({ storageUsedBytes: 620_000n });
    prisma.$transaction.mockImplementation(
      async (fn: (tx: typeof prisma) => Promise<unknown>) => fn(prisma),
    );
    prisma.photoEdit.update.mockResolvedValue({
      ...existing,
      retouchDriveFileId: '1NewRetouchDriveFileId456',
      retouchSizeBytes: 140_000n,
    });

    const updated = await service.update(
      userId,
      photoId,
      {
        retouchDriveFileId: '1NewRetouchDriveFileId456',
        retouchMimeType: 'image/png',
        retouchSizeBytes: 140_000,
      },
      googleAccessToken,
    );

    expect(updated.retouchDriveFileId).toBe('1NewRetouchDriveFileId456');
    expect(mediaService.deleteDriveFile).toHaveBeenCalledWith(
      '1OldRetouchDriveFileId123',
      googleAccessToken,
    );
  });

  it('replaces old Drive subject mask PNG and saves editHistory', async () => {
    const existing = {
      id: photoId,
      userId,
      displayName: 'Street.RAF',
      exifSummary: '35mm',
      megapixelsText: '26 MP',
      filmStock: FilmStockId.PROVIA,
      params: { clarity: 1 },
      activeRecipeId: null,
      source: PhotoSource.IMPORTED,
      originalDriveFileId: '1OriginalDriveFileId12345',
      originalFileName: 'Street.RAF',
      originalMimeType: 'image/x-fuji-raf',
      originalSizeBytes: 500_000n,
      thumbnailDriveFileId: null,
      thumbnailMimeType: null,
      thumbnailSizeBytes: 0n,
      retouchDriveFileId: null,
      retouchMimeType: null,
      retouchSizeBytes: 0n,
      subjectMaskDriveFileId: '1OldMaskDriveFileId12345',
      subjectMaskMimeType: 'image/png',
      subjectMaskSizeBytes: 30_000n,
      editHistory: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    };

    const nextHistory = {
      past: [
        {
          filmStock: FilmStockId.PROVIA,
          params: { clarity: 0 },
          activeRecipeId: null,
          activeCommunityRecipe: null,
        },
      ],
      future: [],
    };

    prisma.photoEdit.findFirst.mockResolvedValue(existing);
    prisma.user.findUnique.mockResolvedValue({ storageUsedBytes: 530_000n });
    prisma.$transaction.mockImplementation(
      async (fn: (tx: typeof prisma) => Promise<unknown>) => fn(prisma),
    );
    prisma.photoEdit.update.mockResolvedValue({
      ...existing,
      subjectMaskDriveFileId: '1NewMaskDriveFileId67890',
      subjectMaskSizeBytes: 35_000n,
      editHistory: nextHistory,
    });

    const updated = await service.update(
      userId,
      photoId,
      {
        subjectMaskDriveFileId: '1NewMaskDriveFileId67890',
        subjectMaskMimeType: 'image/png',
        subjectMaskSizeBytes: 35_000,
        editHistory: nextHistory,
      },
      googleAccessToken,
    );

    expect(updated.subjectMaskDriveFileId).toBe('1NewMaskDriveFileId67890');
    expect(updated.editHistory).toEqual(nextHistory);
    expect(mediaService.deleteDriveFile).toHaveBeenCalledWith(
      '1OldMaskDriveFileId12345',
      googleAccessToken,
    );
  });

  it('returns 404 when accessing another user photo', async () => {
    prisma.photoEdit.findFirst.mockResolvedValue(null);

    await expect(service.findOne(userId, photoId)).rejects.toThrow(
      NotFoundException,
    );
  });

  it('accepts dynamicRange, colorChromeEffect, and colorChromeBlue in CreatePhotoDto params', async () => {
    const pipe = new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    });

    const validated = (await pipe.transform(
      {
        displayName: 'DSCF0790.RAF',
        filmStock: FilmStockId.CLASSIC_NEG,
        source: PhotoSource.IMPORTED,
        originalDriveFileId: '1CopiedOriginalDriveFileId123',
        originalFileName: 'DSCF0790.RAF',
        originalMimeType: 'image/x-fuji-raf',
        originalSizeBytes: 8_200_000,
        params: {
          exposure: 0,
          dynamicRange: 'DR200',
          colorChromeEffect: 'WEAK',
          colorChromeBlue: 'STRONG',
          clarity: 0,
        },
      },
      { type: 'body', metatype: CreatePhotoDto },
    )) as CreatePhotoDto;

    expect(validated.params.dynamicRange).toBe('DR200');
    expect(validated.params.colorChromeEffect).toBe('WEAK');
    expect(validated.params.colorChromeBlue).toBe('STRONG');
  });

  it('accepts valid healingSpots in CreatePhotoDto params', async () => {
    const pipe = new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    });

    const validated = (await pipe.transform(
      {
        displayName: 'Portrait.JPG',
        filmStock: FilmStockId.CLASSIC_NEG,
        source: PhotoSource.IMPORTED,
        originalDriveFileId: '1CopiedOriginalDriveFileId123',
        originalFileName: 'Portrait.JPG',
        originalMimeType: 'image/jpeg',
        originalSizeBytes: 2_500_000,
        params: {
          clarity: 0,
          healingSpots: [
            {
              id: 'spot_1',
              x: 0.48,
              y: 0.35,
              radius: 0.015,
              sourceX: 0.51,
              sourceY: 0.36,
              feather: 0.5,
              opacity: 1,
              mode: 'heal',
            },
          ],
        },
      },
      { type: 'body', metatype: CreatePhotoDto },
    )) as CreatePhotoDto;

    expect(validated.params.healingSpots).toHaveLength(1);
    expect(validated.params.healingSpots?.[0]).toMatchObject({
      id: 'spot_1',
      x: 0.48,
      y: 0.35,
      radius: 0.015,
      sourceX: 0.51,
      sourceY: 0.36,
      feather: 0.5,
      opacity: 1,
      mode: 'heal',
    });
  });

  it('rejects out-of-range healingSpots in CreatePhotoDto params', async () => {
    const pipe = new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    });

    await expect(
      pipe.transform(
        {
          displayName: 'Portrait.JPG',
          filmStock: FilmStockId.CLASSIC_NEG,
          source: PhotoSource.IMPORTED,
          originalDriveFileId: '1CopiedOriginalDriveFileId123',
          originalFileName: 'Portrait.JPG',
          originalMimeType: 'image/jpeg',
          originalSizeBytes: 2_500_000,
          params: {
            healingSpots: [
              {
                x: 1.5,
                y: 0.35,
                radius: 0.015,
              },
            ],
          },
        },
        { type: 'body', metatype: CreatePhotoDto },
      ),
    ).rejects.toThrow(BadRequestException);
  });
});
