import {
  BadRequestException,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { PhotoSource, Prisma } from '@prisma/client';
import type { PaginationQueryDto } from '../common/dto/pagination-query.dto';
import { assertSupportedRawFile } from '../common/utils/raw-file.util';
import { assertValidDriveFileId } from '../common/utils/url-validation.util';
import { MediaService } from '../media/media.service';
import { PrismaService } from '../prisma/prisma.service';
import type { CreatePhotoDto } from './dto/create-photo.dto';
import {
  type PaginatedPhotoEditsResponse,
  PhotoEditResponseDto,
} from './dto/photo-response.dto';
import type { UpdatePhotoDto } from './dto/update-photo.dto';

@Injectable()
export class PhotosService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly mediaService: MediaService,
  ) {}

  async findAll(
    userId: string,
    query: PaginationQueryDto,
  ): Promise<PaginatedPhotoEditsResponse> {
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const skip = (page - 1) * limit;

    const [items, total] = await this.prisma.$transaction([
      this.prisma.photoEdit.findMany({
        where: { userId },
        orderBy: { updatedAt: 'desc' },
        skip,
        take: limit,
      }),
      this.prisma.photoEdit.count({
        where: { userId },
      }),
    ]);

    return {
      items: items.map((item) => PhotoEditResponseDto.fromEntity(item)),
      meta: {
        page,
        limit,
        total,
        totalPages: total === 0 ? 0 : Math.ceil(total / limit),
      },
    };
  }

  async findOne(userId: string, id: string): Promise<PhotoEditResponseDto> {
    const photo = await this.prisma.photoEdit.findFirst({
      where: { id, userId },
    });
    if (!photo) {
      throw new NotFoundException('Photo edit not found');
    }
    return PhotoEditResponseDto.fromEntity(photo);
  }

  async create(
    userId: string,
    dto: CreatePhotoDto,
    googleAccessToken?: string,
  ): Promise<PhotoEditResponseDto> {
    assertValidDriveFileId(dto.originalDriveFileId, 'originalDriveFileId');
    assertSupportedRawFile(dto.originalMimeType, [dto.originalFileName]);

    if (dto.thumbnailDriveFileId) {
      assertValidDriveFileId(dto.thumbnailDriveFileId, 'thumbnailDriveFileId');
    }
    if (dto.retouchDriveFileId) {
      assertValidDriveFileId(dto.retouchDriveFileId, 'retouchDriveFileId');
    }
    if (dto.subjectMaskDriveFileId) {
      assertValidDriveFileId(
        dto.subjectMaskDriveFileId,
        'subjectMaskDriveFileId',
      );
    }

    if (googleAccessToken) {
      await this.mediaService.verifyOwnedDriveFile(
        dto.originalDriveFileId,
        userId,
        googleAccessToken,
      );
      if (dto.thumbnailDriveFileId) {
        await this.mediaService.verifyOwnedDriveFile(
          dto.thumbnailDriveFileId,
          userId,
          googleAccessToken,
        );
      }
      if (dto.retouchDriveFileId) {
        await this.mediaService.verifyOwnedDriveFile(
          dto.retouchDriveFileId,
          userId,
          googleAccessToken,
        );
      }
      if (dto.subjectMaskDriveFileId) {
        await this.mediaService.verifyOwnedDriveFile(
          dto.subjectMaskDriveFileId,
          userId,
          googleAccessToken,
        );
      }
    }

    if (dto.activeRecipeId) {
      await this.assertRecipeOwnership(userId, dto.activeRecipeId);
    }

    const originalSize = BigInt(dto.originalSizeBytes);
    const thumbnailSize = BigInt(
      dto.thumbnailDriveFileId ? (dto.thumbnailSizeBytes ?? 0) : 0,
    );
    const retouchSize = BigInt(
      dto.retouchDriveFileId ? (dto.retouchSizeBytes ?? 0) : 0,
    );
    const subjectMaskSize = BigInt(
      dto.subjectMaskDriveFileId ? (dto.subjectMaskSizeBytes ?? 0) : 0,
    );
    const addedBytes =
      originalSize + thumbnailSize + retouchSize + subjectMaskSize;

    const created = await this.prisma.$transaction(async (tx) => {
      const photo = await tx.photoEdit.create({
        data: {
          userId,
          displayName: dto.displayName,
          exifSummary: dto.exifSummary ?? '',
          megapixelsText: dto.megapixelsText ?? '',
          filmStock: dto.filmStock,
          params: dto.params as Prisma.InputJsonValue,
          activeRecipeId: dto.activeRecipeId ?? null,
          source: dto.source ?? PhotoSource.IMPORTED,
          originalDriveFileId: dto.originalDriveFileId,
          originalFileName: dto.originalFileName,
          originalMimeType: dto.originalMimeType,
          originalSizeBytes: originalSize,
          thumbnailDriveFileId: dto.thumbnailDriveFileId ?? null,
          thumbnailMimeType: dto.thumbnailDriveFileId
            ? (dto.thumbnailMimeType ?? 'image/jpeg')
            : null,
          thumbnailSizeBytes: thumbnailSize,
          retouchDriveFileId: dto.retouchDriveFileId ?? null,
          retouchMimeType: dto.retouchDriveFileId
            ? (dto.retouchMimeType ?? 'image/png')
            : null,
          retouchSizeBytes: retouchSize,
          subjectMaskDriveFileId: dto.subjectMaskDriveFileId ?? null,
          subjectMaskMimeType: dto.subjectMaskDriveFileId
            ? (dto.subjectMaskMimeType ?? 'image/png')
            : null,
          subjectMaskSizeBytes: subjectMaskSize,
        },
      });

      await tx.user.update({
        where: { id: userId },
        data: {
          storageUsedBytes: {
            increment: addedBytes,
          },
        },
      });

      return photo;
    });

    return PhotoEditResponseDto.fromEntity(created);
  }

  async update(
    userId: string,
    id: string,
    dto: UpdatePhotoDto,
    googleAccessToken?: string,
  ): Promise<PhotoEditResponseDto> {
    const existing = await this.prisma.photoEdit.findFirst({
      where: { id, userId },
    });
    if (!existing) {
      throw new NotFoundException('Photo edit not found');
    }

    if (dto.activeRecipeId) {
      await this.assertRecipeOwnership(userId, dto.activeRecipeId);
    }

    const thumbnailTouched = dto.thumbnailDriveFileId !== undefined;
    let nextThumbnailDriveFileId = existing.thumbnailDriveFileId;
    let nextThumbnailMimeType = existing.thumbnailMimeType;
    let nextThumbnailSize = existing.thumbnailSizeBytes;

    if (dto.thumbnailDriveFileId !== undefined) {
      if (dto.thumbnailDriveFileId === null) {
        nextThumbnailDriveFileId = null;
        nextThumbnailMimeType = null;
        nextThumbnailSize = 0n;
      } else {
        const nextThumbId = dto.thumbnailDriveFileId;
        assertValidDriveFileId(nextThumbId, 'thumbnailDriveFileId');
        if (googleAccessToken) {
          await this.mediaService.verifyOwnedDriveFile(
            nextThumbId,
            userId,
            googleAccessToken,
          );
        }
        nextThumbnailDriveFileId = nextThumbId;
        nextThumbnailMimeType =
          dto.thumbnailMimeType ?? existing.thumbnailMimeType ?? 'image/jpeg';
        nextThumbnailSize =
          dto.thumbnailSizeBytes !== undefined
            ? BigInt(dto.thumbnailSizeBytes)
            : existing.thumbnailSizeBytes;
      }
    } else if (dto.thumbnailSizeBytes !== undefined) {
      nextThumbnailSize = BigInt(dto.thumbnailSizeBytes);
    }

    const oldThumbnailToDelete =
      existing.thumbnailDriveFileId &&
      existing.thumbnailDriveFileId !== nextThumbnailDriveFileId
        ? existing.thumbnailDriveFileId
        : null;

    const retouchTouched = dto.retouchDriveFileId !== undefined;
    let nextRetouchDriveFileId = existing.retouchDriveFileId;
    let nextRetouchMimeType = existing.retouchMimeType;
    let nextRetouchSize = existing.retouchSizeBytes;

    if (dto.retouchDriveFileId !== undefined) {
      if (dto.retouchDriveFileId === null) {
        nextRetouchDriveFileId = null;
        nextRetouchMimeType = null;
        nextRetouchSize = 0n;
      } else {
        const nextRetouchId = dto.retouchDriveFileId;
        assertValidDriveFileId(nextRetouchId, 'retouchDriveFileId');
        if (googleAccessToken) {
          await this.mediaService.verifyOwnedDriveFile(
            nextRetouchId,
            userId,
            googleAccessToken,
          );
        }
        nextRetouchDriveFileId = nextRetouchId;
        nextRetouchMimeType =
          dto.retouchMimeType ?? existing.retouchMimeType ?? 'image/png';
        nextRetouchSize =
          dto.retouchSizeBytes !== undefined
            ? BigInt(dto.retouchSizeBytes)
            : existing.retouchSizeBytes;
      }
    } else if (dto.retouchSizeBytes !== undefined) {
      nextRetouchSize = BigInt(dto.retouchSizeBytes);
    }

    const oldRetouchToDelete =
      existing.retouchDriveFileId &&
      existing.retouchDriveFileId !== nextRetouchDriveFileId
        ? existing.retouchDriveFileId
        : null;

    const subjectMaskTouched = dto.subjectMaskDriveFileId !== undefined;
    let nextSubjectMaskDriveFileId = existing.subjectMaskDriveFileId;
    let nextSubjectMaskMimeType = existing.subjectMaskMimeType;
    let nextSubjectMaskSize = existing.subjectMaskSizeBytes;

    if (dto.subjectMaskDriveFileId !== undefined) {
      if (dto.subjectMaskDriveFileId === null) {
        nextSubjectMaskDriveFileId = null;
        nextSubjectMaskMimeType = null;
        nextSubjectMaskSize = 0n;
      } else {
        const nextMaskId = dto.subjectMaskDriveFileId;
        assertValidDriveFileId(nextMaskId, 'subjectMaskDriveFileId');
        if (googleAccessToken) {
          await this.mediaService.verifyOwnedDriveFile(
            nextMaskId,
            userId,
            googleAccessToken,
          );
        }
        nextSubjectMaskDriveFileId = nextMaskId;
        nextSubjectMaskMimeType =
          dto.subjectMaskMimeType ??
          existing.subjectMaskMimeType ??
          'image/png';
        nextSubjectMaskSize =
          dto.subjectMaskSizeBytes !== undefined
            ? BigInt(dto.subjectMaskSizeBytes)
            : existing.subjectMaskSizeBytes;
      }
    } else if (dto.subjectMaskSizeBytes !== undefined) {
      nextSubjectMaskSize = BigInt(dto.subjectMaskSizeBytes);
    }

    const oldSubjectMaskToDelete =
      existing.subjectMaskDriveFileId &&
      existing.subjectMaskDriveFileId !== nextSubjectMaskDriveFileId
        ? existing.subjectMaskDriveFileId
        : null;

    if (
      (oldThumbnailToDelete || oldRetouchToDelete || oldSubjectMaskToDelete) &&
      !googleAccessToken
    ) {
      throw new UnauthorizedException(
        'X-Google-Access-Token header is required to delete replaced files from Google Drive',
      );
    }

    const sizeDelta =
      nextThumbnailSize -
      existing.thumbnailSizeBytes +
      (nextRetouchSize - existing.retouchSizeBytes) +
      (nextSubjectMaskSize - existing.subjectMaskSizeBytes);

    const updated = await this.prisma.$transaction(async (tx) => {
      if (sizeDelta !== 0n) {
        const user = await tx.user.findUnique({
          where: { id: userId },
          select: { storageUsedBytes: true },
        });
        if (!user) {
          throw new NotFoundException('User not found');
        }
        const nextUsed = user.storageUsedBytes + sizeDelta;
        await tx.user.update({
          where: { id: userId },
          data: {
            storageUsedBytes: nextUsed < 0n ? 0n : nextUsed,
          },
        });
      }

      const updateData: Prisma.PhotoEditUncheckedUpdateInput = {};
      if (dto.displayName !== undefined)
        updateData.displayName = dto.displayName;
      if (dto.filmStock !== undefined) updateData.filmStock = dto.filmStock;
      if (dto.params !== undefined)
        updateData.params = dto.params as Prisma.InputJsonValue;
      if (dto.activeRecipeId !== undefined)
        updateData.activeRecipeId = dto.activeRecipeId;
      if (dto.editHistory !== undefined) {
        updateData.editHistory =
          dto.editHistory === null
            ? Prisma.JsonNull
            : (dto.editHistory as unknown as Prisma.InputJsonValue);
      }
      if (thumbnailTouched || dto.thumbnailSizeBytes !== undefined) {
        updateData.thumbnailDriveFileId = nextThumbnailDriveFileId;
        updateData.thumbnailMimeType = nextThumbnailMimeType;
        updateData.thumbnailSizeBytes = nextThumbnailSize;
      }
      if (retouchTouched || dto.retouchSizeBytes !== undefined) {
        updateData.retouchDriveFileId = nextRetouchDriveFileId;
        updateData.retouchMimeType = nextRetouchMimeType;
        updateData.retouchSizeBytes = nextRetouchSize;
      }
      if (subjectMaskTouched || dto.subjectMaskSizeBytes !== undefined) {
        updateData.subjectMaskDriveFileId = nextSubjectMaskDriveFileId;
        updateData.subjectMaskMimeType = nextSubjectMaskMimeType;
        updateData.subjectMaskSizeBytes = nextSubjectMaskSize;
      }

      return tx.photoEdit.update({
        where: { id: existing.id },
        data: updateData,
      });
    });

    if (oldThumbnailToDelete && googleAccessToken) {
      await this.mediaService.deleteDriveFile(
        oldThumbnailToDelete,
        googleAccessToken,
      );
    }
    if (oldRetouchToDelete && googleAccessToken) {
      await this.mediaService.deleteDriveFile(
        oldRetouchToDelete,
        googleAccessToken,
      );
    }
    if (oldSubjectMaskToDelete && googleAccessToken) {
      await this.mediaService.deleteDriveFile(
        oldSubjectMaskToDelete,
        googleAccessToken,
      );
    }

    return PhotoEditResponseDto.fromEntity(updated);
  }

  async remove(
    userId: string,
    id: string,
    googleAccessToken: string,
    confirmed: boolean,
  ): Promise<{ deleted: true; id: string }> {
    if (!confirmed) {
      throw new BadRequestException(
        'Explicit user confirmation (?confirm=true) is required before deleting files from Google Drive',
      );
    }

    const deletedPhoto = await this.prisma.$transaction(async (tx) => {
      const existing = await tx.photoEdit.findFirst({
        where: { id, userId },
      });
      if (!existing) {
        throw new NotFoundException('Photo edit not found');
      }

      await tx.photoEdit.delete({
        where: { id: existing.id },
      });

      const user = await tx.user.findUnique({
        where: { id: userId },
        select: { storageUsedBytes: true },
      });

      if (user) {
        const freedBytes =
          existing.originalSizeBytes +
          existing.thumbnailSizeBytes +
          existing.retouchSizeBytes +
          existing.subjectMaskSizeBytes;
        const remaining = user.storageUsedBytes - freedBytes;
        await tx.user.update({
          where: { id: userId },
          data: {
            storageUsedBytes: remaining < 0n ? 0n : remaining,
          },
        });
      }

      return existing;
    });

    const filesToDelete = [deletedPhoto.originalDriveFileId];
    if (deletedPhoto.thumbnailDriveFileId) {
      filesToDelete.push(deletedPhoto.thumbnailDriveFileId);
    }
    if (deletedPhoto.retouchDriveFileId) {
      filesToDelete.push(deletedPhoto.retouchDriveFileId);
    }
    if (deletedPhoto.subjectMaskDriveFileId) {
      filesToDelete.push(deletedPhoto.subjectMaskDriveFileId);
    }

    await this.mediaService.deleteDriveFiles(filesToDelete, googleAccessToken);
    return { deleted: true, id: deletedPhoto.id };
  }

  async removeAll(
    userId: string,
    googleAccessToken: string,
    confirmed: boolean,
  ): Promise<{ deletedCount: number }> {
    if (!confirmed) {
      throw new BadRequestException(
        'Explicit user confirmation (?confirm=true) is required before deleting all files from Google Drive',
      );
    }

    const photos = await this.prisma.$transaction(async (tx) => {
      const existingPhotos = await tx.photoEdit.findMany({
        where: { userId },
        select: {
          originalDriveFileId: true,
          thumbnailDriveFileId: true,
          retouchDriveFileId: true,
          subjectMaskDriveFileId: true,
        },
      });

      if (existingPhotos.length > 0) {
        await tx.photoEdit.deleteMany({
          where: { userId },
        });
      }

      await tx.user.update({
        where: { id: userId },
        data: { storageUsedBytes: 0n },
      });

      return existingPhotos;
    });

    const filesToDelete: string[] = [];
    for (const photo of photos) {
      filesToDelete.push(photo.originalDriveFileId);
      if (photo.thumbnailDriveFileId) {
        filesToDelete.push(photo.thumbnailDriveFileId);
      }
      if (photo.retouchDriveFileId) {
        filesToDelete.push(photo.retouchDriveFileId);
      }
      if (photo.subjectMaskDriveFileId) {
        filesToDelete.push(photo.subjectMaskDriveFileId);
      }
    }

    await this.mediaService.deleteDriveFiles(filesToDelete, googleAccessToken);
    return { deletedCount: photos.length };
  }

  private async assertRecipeOwnership(
    userId: string,
    recipeId: string,
  ): Promise<void> {
    const recipe = await this.prisma.customRecipe.findFirst({
      where: { id: recipeId, userId },
      select: { id: true },
    });
    if (!recipe) {
      throw new BadRequestException(
        'activeRecipeId does not reference a valid recipe owned by the user',
      );
    }
  }
}
