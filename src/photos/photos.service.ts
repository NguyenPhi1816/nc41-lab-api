import {
  BadRequestException,
  Injectable,
  NotFoundException,
  PayloadTooLargeException,
} from '@nestjs/common';
import { PhotoSource, type Prisma } from '@prisma/client';
import type { PaginationQueryDto } from '../common/dto/pagination-query.dto';
import {
  assertSafeCloudinaryPublicId,
  assertSafeHttpsUrl,
} from '../common/utils/url-validation.util';
import type { CloudinaryResourceType } from '../media/dto/upload-signature.dto';
import {
  type CloudinaryAssetRef,
  MediaService,
} from '../media/media.service';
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
  ): Promise<PhotoEditResponseDto> {
    assertSafeCloudinaryPublicId(dto.originalPublicId, userId, 'originals');
    assertSafeHttpsUrl(dto.originalUrl, 'originalUrl');

    const hasThumbId = Boolean(dto.thumbnailPublicId);
    const hasThumbUrl = Boolean(dto.thumbnailUrl);
    if (hasThumbId !== hasThumbUrl) {
      throw new BadRequestException(
        'thumbnailPublicId and thumbnailUrl must be provided together',
      );
    }

    if (dto.thumbnailPublicId && dto.thumbnailUrl) {
      assertSafeCloudinaryPublicId(dto.thumbnailPublicId, userId, 'thumbnails');
      assertSafeHttpsUrl(dto.thumbnailUrl, 'thumbnailUrl');
    }

    if (dto.activeRecipeId) {
      await this.assertRecipeOwnership(userId, dto.activeRecipeId);
    }

    const originalSize = BigInt(dto.originalSizeBytes);
    const thumbnailSize = BigInt(dto.thumbnailPublicId ? (dto.thumbnailSizeBytes ?? 0) : 0);
    const addedBytes = originalSize + thumbnailSize;

    const created = await this.prisma.$transaction(async (tx) => {
      const user = await tx.user.findUnique({
        where: { id: userId },
        select: { id: true, storageQuotaBytes: true, storageUsedBytes: true },
      });
      if (!user) {
        throw new NotFoundException('User not found');
      }

      if (user.storageUsedBytes + addedBytes > user.storageQuotaBytes) {
        throw new PayloadTooLargeException(
          'Storage quota exceeded for this upload',
        );
      }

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
          originalPublicId: dto.originalPublicId,
          originalUrl: dto.originalUrl,
          originalResourceType: dto.originalResourceType,
          originalSizeBytes: originalSize,
          thumbnailPublicId: dto.thumbnailPublicId ?? null,
          thumbnailUrl: dto.thumbnailUrl ?? null,
          thumbnailSizeBytes: thumbnailSize,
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

    const thumbnailTouched =
      dto.thumbnailPublicId !== undefined || dto.thumbnailUrl !== undefined;

    if (thumbnailTouched) {
      const clearingThumb =
        dto.thumbnailPublicId === null &&
        (dto.thumbnailUrl === null || dto.thumbnailUrl === undefined);

      if (!clearingThumb) {
        if (!dto.thumbnailPublicId || !dto.thumbnailUrl) {
          throw new BadRequestException(
            'thumbnailPublicId and thumbnailUrl must both be provided when updating thumbnail',
          );
        }
        assertSafeCloudinaryPublicId(
          dto.thumbnailPublicId,
          userId,
          'thumbnails',
        );
        assertSafeHttpsUrl(dto.thumbnailUrl, 'thumbnailUrl');
      }
    }

    let nextThumbnailPublicId = existing.thumbnailPublicId;
    let nextThumbnailUrl = existing.thumbnailUrl;
    let nextThumbnailSize = existing.thumbnailSizeBytes;

    if (thumbnailTouched) {
      if (dto.thumbnailPublicId === null) {
        nextThumbnailPublicId = null;
        nextThumbnailUrl = null;
        nextThumbnailSize = 0n;
      } else {
        nextThumbnailPublicId = dto.thumbnailPublicId ?? null;
        nextThumbnailUrl = dto.thumbnailUrl ?? null;
        nextThumbnailSize =
          dto.thumbnailSizeBytes !== undefined
            ? BigInt(dto.thumbnailSizeBytes)
            : existing.thumbnailSizeBytes;
      }
    } else if (dto.thumbnailSizeBytes !== undefined) {
      nextThumbnailSize = BigInt(dto.thumbnailSizeBytes);
    }

    const sizeDelta = nextThumbnailSize - existing.thumbnailSizeBytes;
    const oldThumbnailToDelete =
      existing.thumbnailPublicId &&
      existing.thumbnailPublicId !== nextThumbnailPublicId
        ? existing.thumbnailPublicId
        : null;

    const updated = await this.prisma.$transaction(async (tx) => {
      if (sizeDelta !== 0n) {
        const user = await tx.user.findUnique({
          where: { id: userId },
          select: { storageQuotaBytes: true, storageUsedBytes: true },
        });
        if (!user) {
          throw new NotFoundException('User not found');
        }

        const nextUsed = user.storageUsedBytes + sizeDelta;
        if (sizeDelta > 0n && nextUsed > user.storageQuotaBytes) {
          throw new PayloadTooLargeException(
            'Storage quota exceeded when updating thumbnail',
          );
        }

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
      if (thumbnailTouched || dto.thumbnailSizeBytes !== undefined) {
        updateData.thumbnailPublicId = nextThumbnailPublicId;
        updateData.thumbnailUrl = nextThumbnailUrl;
        updateData.thumbnailSizeBytes = nextThumbnailSize;
      }

      return tx.photoEdit.update({
        where: { id: existing.id },
        data: updateData,
      });
    });

    if (oldThumbnailToDelete) {
      await this.mediaService.deleteAsset(oldThumbnailToDelete, 'image');
    }

    return PhotoEditResponseDto.fromEntity(updated);
  }

  async remove(
    userId: string,
    id: string,
  ): Promise<{ deleted: true; id: string }> {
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
          existing.originalSizeBytes + existing.thumbnailSizeBytes;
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

    const assetsToDelete: CloudinaryAssetRef[] = [
      {
        publicId: deletedPhoto.originalPublicId,
        resourceType: this.toResourceType(deletedPhoto.originalResourceType),
      },
    ];
    if (deletedPhoto.thumbnailPublicId) {
      assetsToDelete.push({
        publicId: deletedPhoto.thumbnailPublicId,
        resourceType: 'image',
      });
    }

    await this.mediaService.deleteAssets(assetsToDelete);
    return { deleted: true, id: deletedPhoto.id };
  }

  async removeAll(userId: string): Promise<{ deletedCount: number }> {
    const photos = await this.prisma.$transaction(async (tx) => {
      const existingPhotos = await tx.photoEdit.findMany({
        where: { userId },
        select: {
          originalPublicId: true,
          originalResourceType: true,
          thumbnailPublicId: true,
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

    const assetsToDelete: CloudinaryAssetRef[] = [];
    for (const photo of photos) {
      assetsToDelete.push({
        publicId: photo.originalPublicId,
        resourceType: this.toResourceType(photo.originalResourceType),
      });
      if (photo.thumbnailPublicId) {
        assetsToDelete.push({
          publicId: photo.thumbnailPublicId,
          resourceType: 'image',
        });
      }
    }

    await this.mediaService.deleteAssets(assetsToDelete);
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

  private toResourceType(rawType: string): CloudinaryResourceType {
    return rawType === 'raw' ? 'raw' : 'image';
  }
}
