import {
  BadGatewayException,
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  PayloadTooLargeException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Readable } from 'node:stream';
import type { ReadableStream as NodeWebReadableStream } from 'node:stream/web';
import { assertSupportedRawFile } from '../common/utils/raw-file.util';
import { assertValidDriveFileId } from '../common/utils/url-validation.util';
import { PrismaService } from '../prisma/prisma.service';
import { UsersService } from '../users/users.service';
import type {
  ImportDriveFileDto,
  ImportDriveFileResponseDto,
} from './dto/import-drive-file.dto';
import type {
  DriveFoldersResponseDto,
  DriveQuotaResponseDto,
  UploadSessionDto,
  UploadSessionResponseDto,
} from './dto/upload-session.dto';

const DRIVE_API_BASE = 'https://www.googleapis.com/drive/v3';
const DRIVE_UPLOAD_BASE = 'https://www.googleapis.com/upload/drive/v3';
const FOLDER_MIME_TYPE = 'application/vnd.google-apps.folder';
const SHORTCUT_MIME_TYPE = 'application/vnd.google-apps.shortcut';
const GOOGLE_APPS_MIME_PREFIX = 'application/vnd.google-apps.';
const MAX_IMPORT_FILE_SIZE_BYTES = 250 * 1024 * 1024; // 250 MB

interface DriveFileMetadata {
  id: string;
  name?: string;
  mimeType?: string;
  size?: string;
  trashed?: boolean;
  parents?: string[];
  appProperties?: Record<string, string>;
  capabilities?: {
    canCopy?: boolean;
  };
  shortcutDetails?: {
    targetId?: string;
    targetMimeType?: string;
  };
}

interface DriveAboutResponse {
  storageQuota?: {
    limit?: string;
    usage?: string;
    usageInDrive?: string;
    usageInDriveTrash?: string;
  };
}

@Injectable()
export class MediaService {
  private readonly logger = new Logger(MediaService.name);
  private readonly rootFolderName: string;

  constructor(
    private readonly configService: ConfigService,
    private readonly prisma: PrismaService,
    private readonly usersService: UsersService,
  ) {
    this.rootFolderName =
      this.configService.get<string>('google.driveRootFolderName') ||
      'NC41 Lab';
  }

  async ensureUserFolders(
    userId: string,
    googleAccessToken: string,
  ): Promise<DriveFoldersResponseDto> {
    const user = await this.usersService.findByIdOrThrow(userId);

    const rootFolderId = await this.resolveOrCreateFolder(
      googleAccessToken,
      this.rootFolderName,
      undefined,
      user.driveRootFolderId,
      'root',
    );

    const [originalsFolderId, thumbnailsFolderId, retouchFolderId] =
      await Promise.all([
        this.resolveOrCreateFolder(
          googleAccessToken,
          'originals',
          rootFolderId,
          user.driveOriginalsFolderId,
          'originals',
        ),
        this.resolveOrCreateFolder(
          googleAccessToken,
          'thumbnails',
          rootFolderId,
          user.driveThumbnailsFolderId,
          'thumbnails',
        ),
        this.resolveOrCreateFolder(
          googleAccessToken,
          'retouch',
          rootFolderId,
          user.driveRetouchFolderId,
          'retouch',
        ),
      ]);

    if (
      user.driveRootFolderId !== rootFolderId ||
      user.driveOriginalsFolderId !== originalsFolderId ||
      user.driveThumbnailsFolderId !== thumbnailsFolderId ||
      user.driveRetouchFolderId !== retouchFolderId
    ) {
      await this.usersService.update(userId, {
        driveRootFolderId: rootFolderId,
        driveOriginalsFolderId: originalsFolderId,
        driveThumbnailsFolderId: thumbnailsFolderId,
        driveRetouchFolderId: retouchFolderId,
      });
    }

    return {
      rootFolderId,
      originalsFolderId,
      thumbnailsFolderId,
      retouchFolderId,
    };
  }

  async getDriveQuota(
    userId: string,
    googleAccessToken: string,
  ): Promise<DriveQuotaResponseDto> {
    const [user, aboutRes] = await Promise.all([
      this.usersService.findByIdOrThrow(userId),
      this.driveFetch(
        `${DRIVE_API_BASE}/about?fields=storageQuota`,
        googleAccessToken,
      ),
    ]);

    const body = (await aboutRes.json()) as DriveAboutResponse;
    const quota = body.storageQuota ?? {};
    const limitBytes = quota.limit ? Number.parseInt(quota.limit, 10) : null;
    const usageBytes = quota.usage ? Number.parseInt(quota.usage, 10) : 0;
    const usageInDriveBytes = quota.usageInDrive
      ? Number.parseInt(quota.usageInDrive, 10)
      : 0;
    const usageInDriveTrashBytes = quota.usageInDriveTrash
      ? Number.parseInt(quota.usageInDriveTrash, 10)
      : 0;

    return {
      limitBytes: Number.isFinite(limitBytes ?? NaN) ? limitBytes : null,
      usageBytes: Number.isFinite(usageBytes) ? usageBytes : 0,
      usageInDriveBytes: Number.isFinite(usageInDriveBytes)
        ? usageInDriveBytes
        : 0,
      usageInDriveTrashBytes: Number.isFinite(usageInDriveTrashBytes)
        ? usageInDriveTrashBytes
        : 0,
      unlimited: limitBytes === null,
      nc41UsedBytes: Number(user.storageUsedBytes),
    };
  }

  async createUploadSession(
    userId: string,
    googleAccessToken: string,
    dto: UploadSessionDto,
    requestOrigin?: string,
  ): Promise<UploadSessionResponseDto> {
    const safeFileName = this.sanitizeFileName(dto.fileName);
    if (dto.purpose === 'original') {
      assertSupportedRawFile(dto.mimeType, [safeFileName]);
    }
    const [folders, quota] = await Promise.all([
      this.ensureUserFolders(userId, googleAccessToken),
      this.getDriveQuota(userId, googleAccessToken),
    ]);

    if (
      !quota.unlimited &&
      quota.limitBytes !== null &&
      quota.usageBytes + dto.fileSizeBytes > quota.limitBytes
    ) {
      throw new PayloadTooLargeException(
        'Google Drive storage quota exceeded. Free up Drive space to upload this file.',
      );
    }

    const folderId =
      dto.purpose === 'original'
        ? folders.originalsFolderId
        : dto.purpose === 'retouch'
          ? folders.retouchFolderId
          : folders.thumbnailsFolderId;

    const headers: Record<string, string> = {
      Authorization: `Bearer ${googleAccessToken}`,
      'Content-Type': 'application/json; charset=UTF-8',
      'X-Upload-Content-Type': dto.mimeType,
      'X-Upload-Content-Length': String(dto.fileSizeBytes),
    };

    const allowedOrigins =
      this.configService.get<string[]>('cors.origins') ?? [];
    if (requestOrigin && allowedOrigins.includes(requestOrigin)) {
      headers.Origin = requestOrigin;
    }

    const initUrl = `${DRIVE_UPLOAD_BASE}/files?uploadType=resumable&fields=id,name,mimeType,size`;
    const response = await fetch(initUrl, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        name: safeFileName,
        parents: [folderId],
        appProperties: {
          app: 'nc41-lab',
          purpose: dto.purpose,
          userId,
        },
      }),
    });

    await this.assertDriveResponseOk(response, 'initiate resumable upload');

    const uploadUrl = response.headers.get('location');
    if (!uploadUrl) {
      throw new BadGatewayException(
        'Google Drive did not return a resumable upload session URL',
      );
    }

    return {
      uploadUrl,
      folderId,
      purpose: dto.purpose,
      fileName: safeFileName,
      mimeType: dto.mimeType,
    };
  }

  async importDriveFile(
    userId: string,
    googleAccessToken: string,
    dto: ImportDriveFileDto,
  ): Promise<ImportDriveFileResponseDto> {
    assertValidDriveFileId(dto.sourceFileId, 'sourceFileId');

    const { sourceFile, effectiveSourceFileId } =
      await this.resolvePickedDriveFile(dto.sourceFileId, googleAccessToken);

    if (sourceFile.trashed) {
      throw new BadRequestException(
        'Selected Google Drive file is in trash and cannot be imported',
      );
    }

    const rawMimeType = (sourceFile.mimeType ?? '').trim().toLowerCase();
    if (rawMimeType.startsWith(GOOGLE_APPS_MIME_PREFIX)) {
      throw new BadRequestException(
        'Google Docs, folders, and native Google Workspace files cannot be imported as photos',
      );
    }

    const candidateName = dto.fileName || sourceFile.name || 'imported-raw';
    assertSupportedRawFile(rawMimeType, [sourceFile.name, dto.fileName]);

    if (sourceFile.capabilities?.canCopy === false) {
      throw new ForbiddenException(
        'Selected Google Drive file cannot be copied due to owner sharing restrictions',
      );
    }

    const sourceSizeBytes = sourceFile.size
      ? Number.parseInt(sourceFile.size, 10)
      : NaN;
    if (!Number.isFinite(sourceSizeBytes) || sourceSizeBytes <= 0) {
      throw new BadRequestException(
        'Selected Google Drive file is empty or does not expose a valid binary size',
      );
    }
    if (sourceSizeBytes > MAX_IMPORT_FILE_SIZE_BYTES) {
      throw new PayloadTooLargeException(
        'Selected Google Drive file exceeds the maximum supported photo size (250 MB)',
      );
    }

    const [folders, quota] = await Promise.all([
      this.ensureUserFolders(userId, googleAccessToken),
      this.getDriveQuota(userId, googleAccessToken),
    ]);

    if (
      !quota.unlimited &&
      quota.limitBytes !== null &&
      quota.usageBytes + sourceSizeBytes > quota.limitBytes
    ) {
      throw new PayloadTooLargeException(
        'Google Drive storage quota exceeded. Free up Drive space to import this file.',
      );
    }

    const safeFileName = this.sanitizeFileName(candidateName);
    const copyUrl = `${DRIVE_API_BASE}/files/${encodeURIComponent(effectiveSourceFileId)}/copy?supportsAllDrives=true&fields=id,name,mimeType,size,parents,appProperties`;
    const copyRes = await fetch(copyUrl, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${googleAccessToken}`,
        'Content-Type': 'application/json; charset=UTF-8',
      },
      body: JSON.stringify({
        name: safeFileName,
        parents: [folders.originalsFolderId],
        appProperties: {
          app: 'nc41-lab',
          purpose: 'original',
          userId,
          importedFromDriveFileId: effectiveSourceFileId,
        },
      }),
    });

    await this.assertDriveResponseOk(
      copyRes,
      'copy picked file into NC41 Lab/originals',
    );

    const copied = (await copyRes.json()) as DriveFileMetadata;
    if (!copied.id) {
      throw new BadGatewayException(
        'Google Drive did not return a file ID for the copied photo',
      );
    }

    const copiedSizeBytes = copied.size
      ? Number.parseInt(copied.size, 10)
      : sourceSizeBytes;
    const finalSizeBytes =
      Number.isFinite(copiedSizeBytes) && copiedSizeBytes > 0
        ? copiedSizeBytes
        : sourceSizeBytes;
    const finalFileName = copied.name?.trim() || safeFileName;
    const finalMimeType =
      copied.mimeType?.trim() ||
      sourceFile.mimeType?.trim() ||
      'application/octet-stream';

    return {
      driveFileId: copied.id,
      sourceFileId: effectiveSourceFileId,
      folderId: folders.originalsFolderId,
      fileName: finalFileName,
      mimeType: finalMimeType,
      fileSizeBytes: finalSizeBytes,
      downloadPath: `/api/v1/media/drive/files/${encodeURIComponent(copied.id)}`,
    };
  }

  async verifyOwnedDriveFile(
    fileId: string,
    userId: string,
    googleAccessToken: string,
  ): Promise<DriveFileMetadata> {
    assertValidDriveFileId(fileId);

    const url = `${DRIVE_API_BASE}/files/${encodeURIComponent(fileId)}?fields=id,name,mimeType,size,trashed,parents,appProperties`;
    const res = await this.driveFetch(url, googleAccessToken);
    const file = (await res.json()) as DriveFileMetadata;

    if (file.trashed) {
      throw new BadRequestException('Referenced Google Drive file is in trash');
    }

    const user = await this.usersService.findByIdOrThrow(userId);
    const ownedByAppProperty =
      file.appProperties?.app === 'nc41-lab' &&
      file.appProperties?.userId === userId;

    const allowedParents = [
      user.driveOriginalsFolderId,
      user.driveThumbnailsFolderId,
      user.driveRetouchFolderId,
    ].filter((id): id is string => Boolean(id));
    const inUserFolder = Boolean(
      file.parents?.some((parentId) => allowedParents.includes(parentId)),
    );

    if (!ownedByAppProperty && !inUserFolder) {
      throw new BadRequestException(
        'Google Drive file does not belong to this user NC41 Lab folder',
      );
    }

    return file;
  }

  async downloadOwnedDriveFile(
    userId: string,
    fileId: string,
    googleAccessToken: string,
  ): Promise<{
    stream: Readable;
    mimeType: string;
    fileName: string;
    contentLength?: string;
  }> {
    assertValidDriveFileId(fileId);

    const photo = await this.prisma.photoEdit.findFirst({
      where: {
        userId,
        OR: [
          { originalDriveFileId: fileId },
          { thumbnailDriveFileId: fileId },
          { retouchDriveFileId: fileId },
          { subjectMaskDriveFileId: fileId },
        ],
      },
      select: {
        originalDriveFileId: true,
        originalFileName: true,
        originalMimeType: true,
        thumbnailDriveFileId: true,
        thumbnailMimeType: true,
        retouchDriveFileId: true,
        retouchMimeType: true,
        subjectMaskDriveFileId: true,
        subjectMaskMimeType: true,
      },
    });

    let resolvedMimeType: string | undefined;
    let resolvedFileName: string | undefined;

    if (photo) {
      if (photo.originalDriveFileId === fileId) {
        resolvedMimeType = photo.originalMimeType ?? undefined;
        resolvedFileName = photo.originalFileName;
      } else if (photo.retouchDriveFileId === fileId) {
        resolvedMimeType = photo.retouchMimeType ?? 'image/png';
        resolvedFileName = `retouch_${photo.originalFileName}.png`;
      } else if (photo.subjectMaskDriveFileId === fileId) {
        resolvedMimeType = photo.subjectMaskMimeType ?? 'image/png';
        resolvedFileName = `subject_mask_${photo.originalFileName}.png`;
      } else {
        resolvedMimeType = photo.thumbnailMimeType ?? undefined;
        resolvedFileName = `thumb_${photo.originalFileName}`;
      }
    } else {
      // Allow streaming freshly uploaded or Drive-imported files that belong to
      // this user's NC41 Lab folders before POST /photos persists the record.
      try {
        const ownedFile = await this.verifyOwnedDriveFile(
          fileId,
          userId,
          googleAccessToken,
        );
        resolvedMimeType = ownedFile.mimeType;
        resolvedFileName = ownedFile.name;
      } catch (error) {
        if (
          error instanceof BadRequestException ||
          error instanceof NotFoundException
        ) {
          throw new NotFoundException(
            'File not found in your NC41 Lab library',
          );
        }
        throw error;
      }
    }

    const url = `${DRIVE_API_BASE}/files/${encodeURIComponent(fileId)}?alt=media`;
    const res = await this.driveFetch(url, googleAccessToken, {
      'Accept-Encoding': 'identity',
    });
    if (!res.body) {
      throw new BadGatewayException(
        'Google Drive returned an empty file stream',
      );
    }

    const stream = Readable.fromWeb(
      res.body as unknown as NodeWebReadableStream<Uint8Array>,
    );

    const mimeType =
      resolvedMimeType ||
      res.headers.get('content-type') ||
      'application/octet-stream';

    const fileName = resolvedFileName || fileId;
    // Node fetch transparently decompresses encoded bodies; forwarding a
    // compressed Content-Length causes browser ERR_FAILED / length mismatch.
    const hasContentEncoding = Boolean(
      res.headers.get('content-encoding')?.trim(),
    );
    const contentLength = hasContentEncoding
      ? undefined
      : (res.headers.get('content-length') ?? undefined);

    return {
      stream,
      mimeType,
      fileName,
      contentLength,
    };
  }

  async deleteDriveFile(
    fileId: string,
    googleAccessToken: string,
  ): Promise<void> {
    if (!fileId) {
      return;
    }

    try {
      assertValidDriveFileId(fileId);
      const url = `${DRIVE_API_BASE}/files/${encodeURIComponent(fileId)}`;
      const res = await fetch(url, {
        method: 'DELETE',
        headers: {
          Authorization: `Bearer ${googleAccessToken}`,
        },
      });

      if (res.status === 404 || res.status === 204 || res.ok) {
        return;
      }

      if (res.status === 401 || res.status === 403) {
        throw new UnauthorizedException(
          'Google Drive access token is invalid, expired, or missing drive.file permission',
        );
      }

      this.logger.warn(
        `Unexpected Google Drive delete status (${res.status}) for file ${fileId}`,
      );
    } catch (error) {
      if (error instanceof UnauthorizedException) {
        throw error;
      }
      this.logger.error(
        `Failed to delete Google Drive file ${fileId}`,
        error instanceof Error ? error.stack : String(error),
      );
    }
  }

  async deleteDriveFiles(
    fileIds: string[],
    googleAccessToken: string,
  ): Promise<void> {
    const uniqueIds = Array.from(new Set(fileIds.filter(Boolean)));
    const concurrency = 5;

    for (let i = 0; i < uniqueIds.length; i += concurrency) {
      const batch = uniqueIds.slice(i, i + concurrency);
      await Promise.all(
        batch.map((fileId) => this.deleteDriveFile(fileId, googleAccessToken)),
      );
    }
  }

  private async resolveOrCreateFolder(
    googleAccessToken: string,
    name: string,
    parentId: string | undefined,
    cachedFolderId: string | null | undefined,
    role: 'root' | 'originals' | 'thumbnails' | 'retouch',
  ): Promise<string> {
    if (cachedFolderId) {
      const existing = await this.checkFolderExists(
        googleAccessToken,
        cachedFolderId,
      );
      if (existing) {
        return cachedFolderId;
      }
    }

    const escapedName = name.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
    const clauses = [
      `mimeType = '${FOLDER_MIME_TYPE}'`,
      `name = '${escapedName}'`,
      'trashed = false',
      `appProperties has { key='app' and value='nc41-lab' }`,
      `appProperties has { key='role' and value='${role}' }`,
    ];
    if (parentId) {
      clauses.push(`'${parentId}' in parents`);
    }

    const query = encodeURIComponent(clauses.join(' and '));
    const searchUrl = `${DRIVE_API_BASE}/files?q=${query}&fields=files(id,name)&pageSize=1`;
    const searchRes = await this.driveFetch(searchUrl, googleAccessToken);
    const searchData = (await searchRes.json()) as {
      files?: Array<{ id: string }>;
    };

    if (searchData.files && searchData.files.length > 0) {
      return searchData.files[0].id;
    }

    const createRes = await fetch(`${DRIVE_API_BASE}/files?fields=id`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${googleAccessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        name,
        mimeType: FOLDER_MIME_TYPE,
        ...(parentId ? { parents: [parentId] } : {}),
        appProperties: {
          app: 'nc41-lab',
          role,
        },
      }),
    });

    await this.assertDriveResponseOk(createRes, `create folder ${name}`);
    const created = (await createRes.json()) as { id?: string };
    if (!created.id) {
      throw new BadGatewayException(
        `Google Drive did not return an ID for folder ${name}`,
      );
    }
    return created.id;
  }

  private async checkFolderExists(
    googleAccessToken: string,
    folderId: string,
  ): Promise<boolean> {
    try {
      assertValidDriveFileId(folderId, 'folderId');
    } catch {
      return false;
    }

    const res = await fetch(
      `${DRIVE_API_BASE}/files/${encodeURIComponent(folderId)}?fields=id,mimeType,trashed`,
      {
        headers: { Authorization: `Bearer ${googleAccessToken}` },
      },
    );

    if (res.status === 404) {
      return false;
    }

    await this.assertDriveResponseOk(res, 'verify Drive folder');
    const data = (await res.json()) as DriveFileMetadata;
    return !data.trashed && data.mimeType === FOLDER_MIME_TYPE;
  }

  private async driveFetch(
    url: string,
    googleAccessToken: string,
    extraHeaders?: Record<string, string>,
  ): Promise<Response> {
    const res = await fetch(url, {
      headers: {
        Authorization: `Bearer ${googleAccessToken}`,
        ...extraHeaders,
      },
    });
    await this.assertDriveResponseOk(res, 'call Google Drive API');
    return res;
  }

  private async assertDriveResponseOk(
    res: Response,
    action: string,
  ): Promise<void> {
    if (res.ok) {
      return;
    }

    const errorBody = await res.text().catch(() => '');
    let googleReason: string | undefined;
    let googleMessage: string | undefined;
    try {
      const parsed = JSON.parse(errorBody) as {
        error?: {
          message?: string;
          errors?: Array<{ reason?: string; message?: string }>;
        };
      };
      googleReason = parsed.error?.errors?.[0]?.reason;
      googleMessage = parsed.error?.message;
    } catch {
      // Non-JSON response body from upstream.
    }

    if (res.status === 403 && googleReason === 'accessNotConfigured') {
      this.logger.error(
        `Google Drive API is disabled in GCP project while trying to ${action}: ${googleMessage ?? errorBody.slice(0, 300)}`,
      );
      throw new BadGatewayException(
        'Google Drive API is not enabled in the Google Cloud project',
      );
    }

    if (res.status === 403 && googleReason === 'storageQuotaExceeded') {
      throw new PayloadTooLargeException(
        'Google Drive storage quota exceeded. Free up Drive space to upload this file.',
      );
    }

    if (res.status === 401 || res.status === 403) {
      this.logger.warn(
        `Google Drive ${res.status} (${googleReason ?? 'unknown'}) while trying to ${action}: ${googleMessage ?? errorBody.slice(0, 300)}`,
      );
      throw new UnauthorizedException(
        'Google Drive access token is invalid, expired, or missing drive.file permission',
      );
    }
    if (res.status === 404) {
      throw new NotFoundException('Requested Google Drive resource not found');
    }

    this.logger.error(
      `Google Drive API error while trying to ${action} (${res.status}): ${errorBody.slice(0, 300)}`,
    );
    throw new BadGatewayException(`Failed to ${action} on Google Drive`);
  }

  private async resolvePickedDriveFile(
    sourceFileId: string,
    googleAccessToken: string,
  ): Promise<{ sourceFile: DriveFileMetadata; effectiveSourceFileId: string }> {
    const metadataFields =
      'id,name,mimeType,size,trashed,capabilities(canCopy),shortcutDetails(targetId,targetMimeType)';
    const firstUrl = `${DRIVE_API_BASE}/files/${encodeURIComponent(sourceFileId)}?supportsAllDrives=true&fields=${encodeURIComponent(metadataFields)}`;
    const firstRes = await this.driveFetch(firstUrl, googleAccessToken);
    const firstFile = (await firstRes.json()) as DriveFileMetadata;

    if (
      firstFile.mimeType === SHORTCUT_MIME_TYPE &&
      firstFile.shortcutDetails?.targetId
    ) {
      const targetId = firstFile.shortcutDetails.targetId;
      assertValidDriveFileId(targetId, 'sourceFileId');
      const targetUrl = `${DRIVE_API_BASE}/files/${encodeURIComponent(targetId)}?supportsAllDrives=true&fields=${encodeURIComponent(metadataFields)}`;
      const targetRes = await this.driveFetch(targetUrl, googleAccessToken);
      const targetFile = (await targetRes.json()) as DriveFileMetadata;
      return { sourceFile: targetFile, effectiveSourceFileId: targetId };
    }

    return { sourceFile: firstFile, effectiveSourceFileId: sourceFileId };
  }

  private sanitizeFileName(rawName: string): string {
    const withoutControlChars = Array.from(rawName)
      .map((ch) =>
        ch.charCodeAt(0) < 32 || ch.charCodeAt(0) === 127 ? '_' : ch,
      )
      .join('');
    const cleaned = withoutControlChars
      .replace(/[/\\:*?"<>|]/g, '_')
      .trim()
      .slice(0, 255);
    if (!cleaned || cleaned === '.' || cleaned === '..') {
      throw new BadRequestException('Invalid fileName');
    }
    return cleaned;
  }
}
