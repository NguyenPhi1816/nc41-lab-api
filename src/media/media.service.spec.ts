import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
  PayloadTooLargeException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../prisma/prisma.service';
import { UsersService } from '../users/users.service';
import { MediaService } from './media.service';

describe('MediaService (Google Drive Picker Import)', () => {
  const userId = '11111111-1111-4111-8111-111111111111';
  const googleAccessToken = 'ya29.test_google_picker_access_token';
  const baseUser = {
    id: userId,
    driveRootFolderId: '1RootFolderId123456',
    driveOriginalsFolderId: '1OriginalsFolder123',
    driveThumbnailsFolderId: '1ThumbsFolder123456',
    storageUsedBytes: 1_000_000n,
  };

  let service: MediaService;
  let prisma: {
    photoEdit: {
      findFirst: jest.Mock;
    };
  };
  let usersService: {
    findByIdOrThrow: jest.Mock;
    update: jest.Mock;
  };
  let configService: ConfigService;
  let fetchSpy: jest.SpyInstance<
    ReturnType<typeof fetch>,
    Parameters<typeof fetch>
  >;

  const mockJsonResponse = (body: unknown, ok = true, status = 200): Response =>
    ({
      ok,
      status,
      json: () => Promise.resolve(body),
      text: () => Promise.resolve(JSON.stringify(body)),
      headers: new Headers(),
    }) as Response;

  const resolveFetchUrl = (input: Parameters<typeof fetch>[0]): string => {
    if (typeof input === 'string') return input;
    if (input instanceof URL) return input.href;
    return input.url;
  };

  const createFolderAndQuotaMock = (options?: {
    quotaLimit?: string;
    quotaUsage?: string;
  }) => {
    const quotaLimit = options?.quotaLimit ?? '16106127360';
    const quotaUsage = options?.quotaUsage ?? '10000000';

    return (url: string): Response | null => {
      if (url.includes('/about?fields=storageQuota')) {
        return mockJsonResponse({
          storageQuota: {
            limit: quotaLimit,
            usage: quotaUsage,
            usageInDrive: quotaUsage,
            usageInDriveTrash: '0',
          },
        });
      }
      if (
        url.includes(`/files/${baseUser.driveRootFolderId}?`) ||
        url.includes(`/files/${baseUser.driveOriginalsFolderId}?`) ||
        url.includes(`/files/${baseUser.driveThumbnailsFolderId}?`)
      ) {
        const folderId = url.includes(baseUser.driveRootFolderId)
          ? baseUser.driveRootFolderId
          : url.includes(baseUser.driveOriginalsFolderId)
            ? baseUser.driveOriginalsFolderId
            : baseUser.driveThumbnailsFolderId;
        return mockJsonResponse({
          id: folderId,
          mimeType: 'application/vnd.google-apps.folder',
          trashed: false,
        });
      }
      return null;
    };
  };

  beforeEach(() => {
    prisma = {
      photoEdit: {
        findFirst: jest.fn(),
      },
    };

    usersService = {
      findByIdOrThrow: jest.fn().mockResolvedValue(baseUser),
      update: jest.fn().mockResolvedValue(baseUser),
    };

    configService = new ConfigService({
      google: {
        driveRootFolderName: 'NC41 Lab',
      },
      cors: {
        origins: ['http://localhost:5173'],
      },
    });

    service = new MediaService(
      configService,
      prisma as unknown as PrismaService,
      usersService as unknown as UsersService,
    );

    fetchSpy = jest.spyOn(globalThis, 'fetch');
  });

  afterEach(() => {
    fetchSpy.mockRestore();
  });

  it('copies a picked Drive RAW file into NC41 Lab/originals with appProperties', async () => {
    const sourceFileId = '1PickedSourceFileId12345';
    const copiedFileId = '1CopiedOriginalId6789012';
    const commonHandler = createFolderAndQuotaMock();
    let capturedCopyBody: {
      name: string;
      parents: string[];
      appProperties: Record<string, string>;
    } | null = null;

    fetchSpy.mockImplementation((input, init) => {
      const url = resolveFetchUrl(input);
      const common = commonHandler(url);
      if (common) {
        return Promise.resolve(common);
      }

      if (url.includes(`/files/${sourceFileId}/copy`)) {
        const rawBody = typeof init?.body === 'string' ? init.body : '{}';
        capturedCopyBody = JSON.parse(rawBody) as {
          name: string;
          parents: string[];
          appProperties: Record<string, string>;
        };
        return Promise.resolve(
          mockJsonResponse({
            id: copiedFileId,
            name: 'Tokyo_Night.DNG',
            mimeType: 'image/x-adobe-dng',
            size: '4500000',
            parents: [baseUser.driveOriginalsFolderId],
            appProperties: capturedCopyBody.appProperties,
          }),
        );
      }

      if (url.includes(`/files/${sourceFileId}?`)) {
        return Promise.resolve(
          mockJsonResponse({
            id: sourceFileId,
            name: 'Tokyo_Night.DNG',
            mimeType: 'image/x-adobe-dng',
            size: '4500000',
            trashed: false,
            capabilities: { canCopy: true },
          }),
        );
      }

      return Promise.reject(new Error(`Unexpected fetch URL: ${url}`));
    });

    const result = await service.importDriveFile(userId, googleAccessToken, {
      sourceFileId,
    });

    expect(result).toEqual({
      driveFileId: copiedFileId,
      sourceFileId,
      folderId: baseUser.driveOriginalsFolderId,
      fileName: 'Tokyo_Night.DNG',
      mimeType: 'image/x-adobe-dng',
      fileSizeBytes: 4500000,
      downloadPath: `/api/v1/media/drive/files/${copiedFileId}`,
    });

    expect(capturedCopyBody).toEqual({
      name: 'Tokyo_Night.DNG',
      parents: [baseUser.driveOriginalsFolderId],
      appProperties: {
        app: 'nc41-lab',
        purpose: 'original',
        userId,
        importedFromDriveFileId: sourceFileId,
      },
    });
  });

  it('allows copying camera RAW files (.RAF) reported as application/octet-stream', async () => {
    const sourceFileId = '1FujiRafSourceFileId1234';
    const copiedFileId = '1FujiRafCopiedFileId5678';
    const commonHandler = createFolderAndQuotaMock();

    fetchSpy.mockImplementation((input) => {
      const url = resolveFetchUrl(input);
      const common = commonHandler(url);
      if (common) {
        return Promise.resolve(common);
      }
      if (url.includes(`/files/${sourceFileId}/copy`)) {
        return Promise.resolve(
          mockJsonResponse({
            id: copiedFileId,
            name: 'DSCF1024.RAF',
            mimeType: 'application/octet-stream',
            size: '32505856',
          }),
        );
      }
      if (url.includes(`/files/${sourceFileId}?`)) {
        return Promise.resolve(
          mockJsonResponse({
            id: sourceFileId,
            name: 'DSCF1024.RAF',
            mimeType: 'application/octet-stream',
            size: '32505856',
            trashed: false,
            capabilities: { canCopy: true },
          }),
        );
      }
      return Promise.reject(new Error(`Unexpected fetch URL: ${url}`));
    });

    const result = await service.importDriveFile(userId, googleAccessToken, {
      sourceFileId,
    });

    expect(result.driveFileId).toBe(copiedFileId);
    expect(result.fileName).toBe('DSCF1024.RAF');
    expect(result.fileSizeBytes).toBe(32505856);
  });

  it('resolves a Google Drive shortcut before copying the target RAW file', async () => {
    const shortcutId = '1ShortcutDriveFileId1234';
    const targetFileId = '1TargetImageDriveId56789';
    const copiedFileId = '1CopiedFromTargetId11111';
    const commonHandler = createFolderAndQuotaMock();

    fetchSpy.mockImplementation((input) => {
      const url = resolveFetchUrl(input);
      const common = commonHandler(url);
      if (common) {
        return Promise.resolve(common);
      }
      if (url.includes(`/files/${shortcutId}?`)) {
        return Promise.resolve(
          mockJsonResponse({
            id: shortcutId,
            name: 'Shortcut_To_Photo',
            mimeType: 'application/vnd.google-apps.shortcut',
            trashed: false,
            shortcutDetails: {
              targetId: targetFileId,
              targetMimeType: 'image/x-adobe-dng',
            },
          }),
        );
      }
      if (url.includes(`/files/${targetFileId}/copy`)) {
        return Promise.resolve(
          mockJsonResponse({
            id: copiedFileId,
            name: 'Portrait.DNG',
            mimeType: 'image/x-adobe-dng',
            size: '2200000',
          }),
        );
      }
      if (url.includes(`/files/${targetFileId}?`)) {
        return Promise.resolve(
          mockJsonResponse({
            id: targetFileId,
            name: 'Portrait.DNG',
            mimeType: 'image/x-adobe-dng',
            size: '2200000',
            trashed: false,
            capabilities: { canCopy: true },
          }),
        );
      }
      return Promise.reject(new Error(`Unexpected fetch URL: ${url}`));
    });

    const result = await service.importDriveFile(userId, googleAccessToken, {
      sourceFileId: shortcutId,
    });

    expect(result.sourceFileId).toBe(targetFileId);
    expect(result.driveFileId).toBe(copiedFileId);
  });

  it('rejects non-RAW files including JPEG, PNG, PDFs and SVGs', async () => {
    for (const file of [
      {
        id: '1JpegFileId1234567890',
        name: 'photo.jpg',
        mimeType: 'image/jpeg',
      },
      { id: '1PngFileId12345678901', name: 'photo.png', mimeType: 'image/png' },
      {
        id: '1PdfDocumentFileId12345',
        name: 'invoice.pdf',
        mimeType: 'application/pdf',
      },
      {
        id: '1SvgVectorFileId1234567',
        name: 'logo.svg',
        mimeType: 'image/svg+xml',
      },
    ]) {
      fetchSpy.mockResolvedValueOnce(
        mockJsonResponse({
          id: file.id,
          name: file.name,
          mimeType: file.mimeType,
          size: '12000',
          trashed: false,
          capabilities: { canCopy: true },
        }),
      );

      await expect(
        service.importDriveFile(userId, googleAccessToken, {
          sourceFileId: file.id,
        }),
      ).rejects.toThrow(BadRequestException);
    }
  });

  it('rejects createUploadSession for non-RAW original files', async () => {
    await expect(
      service.createUploadSession(userId, googleAccessToken, {
        purpose: 'original',
        fileName: 'photo.jpg',
        mimeType: 'image/jpeg',
        fileSizeBytes: 500_000,
      }),
    ).rejects.toThrow(BadRequestException);
  });

  it('rejects files whose owner disabled copying', async () => {
    fetchSpy.mockResolvedValueOnce(
      mockJsonResponse({
        id: '1RestrictedFileId123456',
        name: 'locked.raf',
        mimeType: 'image/x-fuji-raf',
        size: '250000',
        trashed: false,
        capabilities: { canCopy: false },
      }),
    );

    await expect(
      service.importDriveFile(userId, googleAccessToken, {
        sourceFileId: '1RestrictedFileId123456',
      }),
    ).rejects.toThrow(ForbiddenException);
  });

  it('rejects import when Google Drive storage quota would be exceeded', async () => {
    const sourceFileId = '1LargePhotoFileId123456';
    const commonHandler = createFolderAndQuotaMock({
      quotaLimit: '100000000',
      quotaUsage: '90000000',
    });

    fetchSpy.mockImplementation((input) => {
      const url = resolveFetchUrl(input);
      const common = commonHandler(url);
      if (common) {
        return Promise.resolve(common);
      }
      if (url.includes(`/files/${sourceFileId}?`)) {
        return Promise.resolve(
          mockJsonResponse({
            id: sourceFileId,
            name: 'large.dng',
            mimeType: 'image/x-adobe-dng',
            size: '50000000',
            trashed: false,
            capabilities: { canCopy: true },
          }),
        );
      }
      return Promise.reject(new Error(`Unexpected fetch URL: ${url}`));
    });

    await expect(
      service.importDriveFile(userId, googleAccessToken, {
        sourceFileId,
      }),
    ).rejects.toThrow(PayloadTooLargeException);
  });

  it('rejects streaming an unowned Drive file not in NC41 Lab folders', async () => {
    prisma.photoEdit.findFirst.mockResolvedValue(null);
    fetchSpy.mockResolvedValueOnce(
      mockJsonResponse({
        id: '1ExternalDriveFileId123',
        name: 'private.jpg',
        mimeType: 'image/jpeg',
        trashed: false,
        parents: ['1SomeOtherFolderId1234'],
      }),
    );

    await expect(
      service.downloadOwnedDriveFile(
        userId,
        '1ExternalDriveFileId123',
        googleAccessToken,
      ),
    ).rejects.toThrow(NotFoundException);
  });
});
