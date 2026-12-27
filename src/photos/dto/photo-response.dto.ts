import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import type {
  FilmStockId,
  PhotoEdit,
  PhotoSource,
  Prisma,
} from '@prisma/client';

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
  originalDriveFileId!: string;

  @ApiProperty()
  originalFileName!: string;

  @ApiProperty()
  originalMimeType!: string;

  @ApiProperty()
  originalSizeBytes!: number;

  @ApiProperty({ example: '/api/v1/media/drive/files/1AbCdEf...' })
  originalContentPath!: string;

  @ApiPropertyOptional({ nullable: true })
  thumbnailDriveFileId!: string | null;

  @ApiPropertyOptional({ nullable: true })
  thumbnailMimeType!: string | null;

  @ApiProperty()
  thumbnailSizeBytes!: number;

  @ApiPropertyOptional({
    nullable: true,
    example: '/api/v1/media/drive/files/1ZyXwVu...',
  })
  thumbnailContentPath!: string | null;

  @ApiPropertyOptional({ nullable: true })
  retouchDriveFileId!: string | null;

  @ApiPropertyOptional({ nullable: true })
  retouchMimeType!: string | null;

  @ApiProperty()
  retouchSizeBytes!: number;

  @ApiPropertyOptional({
    nullable: true,
    example: '/api/v1/media/drive/files/1Retouch...',
  })
  retouchContentPath!: string | null;

  @ApiPropertyOptional({ nullable: true })
  subjectMaskDriveFileId!: string | null;

  @ApiPropertyOptional({ nullable: true })
  subjectMaskMimeType!: string | null;

  @ApiProperty()
  subjectMaskSizeBytes!: number;

  @ApiPropertyOptional({
    nullable: true,
    example: '/api/v1/media/drive/files/1SubjectMask...',
  })
  subjectMaskContentPath!: string | null;

  @ApiPropertyOptional({ nullable: true })
  editHistory!: Prisma.JsonValue | null;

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
    dto.originalDriveFileId = entity.originalDriveFileId;
    dto.originalFileName = entity.originalFileName;
    dto.originalMimeType = entity.originalMimeType;
    dto.originalSizeBytes = Number(entity.originalSizeBytes);
    dto.originalContentPath = `/api/v1/media/drive/files/${entity.originalDriveFileId}`;
    dto.thumbnailDriveFileId = entity.thumbnailDriveFileId;
    dto.thumbnailMimeType = entity.thumbnailMimeType;
    dto.thumbnailSizeBytes = Number(entity.thumbnailSizeBytes);
    dto.thumbnailContentPath = entity.thumbnailDriveFileId
      ? `/api/v1/media/drive/files/${entity.thumbnailDriveFileId}`
      : null;
    dto.retouchDriveFileId = entity.retouchDriveFileId;
    dto.retouchMimeType = entity.retouchMimeType;
    dto.retouchSizeBytes = Number(entity.retouchSizeBytes);
    dto.retouchContentPath = entity.retouchDriveFileId
      ? `/api/v1/media/drive/files/${entity.retouchDriveFileId}`
      : null;
    dto.subjectMaskDriveFileId = entity.subjectMaskDriveFileId;
    dto.subjectMaskMimeType = entity.subjectMaskMimeType;
    dto.subjectMaskSizeBytes = Number(entity.subjectMaskSizeBytes);
    dto.subjectMaskContentPath = entity.subjectMaskDriveFileId
      ? `/api/v1/media/drive/files/${entity.subjectMaskDriveFileId}`
      : null;
    dto.editHistory = entity.editHistory ?? null;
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
