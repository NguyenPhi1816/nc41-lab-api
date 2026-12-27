import { ApiPropertyOptional } from '@nestjs/swagger';
import { FilmStockId } from '@prisma/client';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  Min,
  MinLength,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { FilmParamsDto } from './film-params.dto';

export class CommunityRecipeRefDto {
  @ApiPropertyOptional({ example: 'uuid' })
  @IsString()
  @MinLength(1)
  @MaxLength(128)
  id!: string;

  @ApiPropertyOptional({ example: 'Kodachrome 64' })
  @IsString()
  @MinLength(1)
  @MaxLength(255)
  name!: string;
}

export class EditHistorySnapshotDto {
  @ApiPropertyOptional({ enum: FilmStockId })
  @IsEnum(FilmStockId)
  filmStock!: FilmStockId;

  @ApiPropertyOptional({ type: FilmParamsDto })
  @ValidateNested()
  @Type(() => FilmParamsDto)
  params!: FilmParamsDto;

  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  @IsOptional()
  @ValidateIf((_, value: unknown) => value !== null)
  @IsUUID()
  activeRecipeId?: string | null;

  @ApiPropertyOptional({ type: CommunityRecipeRefDto, nullable: true })
  @IsOptional()
  @ValidateIf((_, value: unknown) => value !== null)
  @ValidateNested()
  @Type(() => CommunityRecipeRefDto)
  activeCommunityRecipe?: CommunityRecipeRefDto | null;
}

export class EditHistoryPayloadDto {
  @ApiPropertyOptional({ type: [EditHistorySnapshotDto] })
  @IsArray()
  @ArrayMaxSize(20)
  @ValidateNested({ each: true })
  @Type(() => EditHistorySnapshotDto)
  past!: EditHistorySnapshotDto[];

  @ApiPropertyOptional({ type: [EditHistorySnapshotDto] })
  @IsArray()
  @ArrayMaxSize(20)
  @ValidateNested({ each: true })
  @Type(() => EditHistorySnapshotDto)
  future!: EditHistorySnapshotDto[];
}

export class UpdatePhotoDto {
  @ApiPropertyOptional({
    example: 'DSCF1024 - Street Edit',
    minLength: 1,
    maxLength: 255,
  })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @MinLength(1)
  @MaxLength(255)
  displayName?: string;

  @ApiPropertyOptional({ enum: FilmStockId, example: FilmStockId.REALA_ACE })
  @IsOptional()
  @IsEnum(FilmStockId)
  filmStock?: FilmStockId;

  @ApiPropertyOptional({ type: FilmParamsDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => FilmParamsDto)
  params?: FilmParamsDto;

  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  @IsOptional()
  @ValidateIf((_, value: unknown) => value !== null)
  @IsUUID()
  activeRecipeId?: string | null;

  @ApiPropertyOptional({
    nullable: true,
    example: '1ZyXwVuTsRqPoNmLkJiHgFeDcBa987654',
  })
  @IsOptional()
  @ValidateIf((_, value: unknown) => value !== null)
  @IsString()
  @MinLength(10)
  @MaxLength(128)
  thumbnailDriveFileId?: string | null;

  @ApiPropertyOptional({ nullable: true, example: 'image/jpeg' })
  @IsOptional()
  @ValidateIf((_, value: unknown) => value !== null)
  @IsString()
  @MinLength(1)
  @MaxLength(128)
  thumbnailMimeType?: string | null;

  @ApiPropertyOptional({ example: 152400, minimum: 0 })
  @IsOptional()
  @IsInt()
  @Min(0)
  thumbnailSizeBytes?: number;

  @ApiPropertyOptional({
    description:
      'Optional (deprecated): kept for backward compatibility; replacing an existing Google Drive thumbnail no longer requires explicit confirmation',
  })
  @IsOptional()
  @IsBoolean()
  confirmReplaceThumbnail?: boolean;

  @ApiPropertyOptional({
    nullable: true,
    example: '1RetouchDriveFileId1234567890',
    description: 'Google Drive file ID of the Layer 2 retouch PNG overlay',
  })
  @IsOptional()
  @ValidateIf((_, value: unknown) => value !== null)
  @IsString()
  @MinLength(10)
  @MaxLength(128)
  retouchDriveFileId?: string | null;

  @ApiPropertyOptional({ nullable: true, example: 'image/png' })
  @IsOptional()
  @ValidateIf((_, value: unknown) => value !== null)
  @IsString()
  @MinLength(1)
  @MaxLength(128)
  retouchMimeType?: string | null;

  @ApiPropertyOptional({ example: 245000, minimum: 0 })
  @IsOptional()
  @IsInt()
  @Min(0)
  retouchSizeBytes?: number;

  @ApiPropertyOptional({
    nullable: true,
    example: '1SubjectMaskDriveFileId123456',
    description: 'Google Drive file ID of the cached AI subject mask PNG',
  })
  @IsOptional()
  @ValidateIf((_, value: unknown) => value !== null)
  @IsString()
  @MinLength(10)
  @MaxLength(128)
  subjectMaskDriveFileId?: string | null;

  @ApiPropertyOptional({ nullable: true, example: 'image/png' })
  @IsOptional()
  @ValidateIf((_, value: unknown) => value !== null)
  @IsString()
  @MinLength(1)
  @MaxLength(128)
  subjectMaskMimeType?: string | null;

  @ApiPropertyOptional({ example: 42000, minimum: 0 })
  @IsOptional()
  @IsInt()
  @Min(0)
  subjectMaskSizeBytes?: number;

  @ApiPropertyOptional({ type: EditHistoryPayloadDto, nullable: true })
  @IsOptional()
  @ValidateIf((_, value: unknown) => value !== null)
  @ValidateNested()
  @Type(() => EditHistoryPayloadDto)
  editHistory?: EditHistoryPayloadDto | null;
}
