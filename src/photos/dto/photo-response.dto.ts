import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import type { FilmStockId, PhotoEdit, PhotoSource, Prisma } from '@prisma/client';

export class PhotoEditResponseDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ format: 'uuid' })
  userId!: string;

  @ApiProperty()
  displayName!: string;

  @ApiProperty()
  exifSummary!: string;

  @ApiProperty()
  megapixelsText!: string;

  @ApiProperty()
  filmStock!: FilmStockId;

  @ApiProperty()
  params!: Prisma.JsonValue;

  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  activeRecipeId!: string | null;

  @ApiProperty()
  source!: PhotoSource;

  @ApiProperty()
  originalPublicId!: string;

  @ApiProperty()
  originalUrl!: string;

  @ApiProperty({ enum: ['image', 'raw'] })
  originalResourceType!: string;

  @ApiProperty()
  originalSizeBytes!: number;

  @ApiPropertyOptional({ nullable: true })
  thumbnailPublicId!: string | null;

  @ApiPropertyOptional({ nullable: true })
  thumbnailUrl!: string | null;

  @ApiProperty()
  thumbnailSizeBytes!: number;

  @ApiProperty()
  createdAt!: Date;

  @ApiProperty()
  updatedAt!: Date;

  static fromEntity(entity: PhotoEdit): PhotoEditResponseDto {
    const dto = new PhotoEditResponseDto();
    dto.id = entity.id;
    dto.userId = entity.userId;
    dto.displayName = entity.displayName;
    dto.exifSummary = entity.exifSummary;
    dto.megapixelsText = entity.megapixelsText;
    dto.filmStock = entity.filmStock;
    dto.params = entity.params;
    dto.activeRecipeId = entity.activeRecipeId;
    dto.source = entity.source;
    dto.originalPublicId = entity.originalPublicId;
    dto.originalUrl = entity.originalUrl;
    dto.originalResourceType = entity.originalResourceType;
    dto.originalSizeBytes = Number(entity.originalSizeBytes);
    dto.thumbnailPublicId = entity.thumbnailPublicId;
    dto.thumbnailUrl = entity.thumbnailUrl;
    dto.thumbnailSizeBytes = Number(entity.thumbnailSizeBytes);
    dto.createdAt = entity.createdAt;
    dto.updatedAt = entity.updatedAt;
    return dto;
  }
}

export interface PaginatedPhotoEditsResponse {
  items: PhotoEditResponseDto[];
  meta: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
}
