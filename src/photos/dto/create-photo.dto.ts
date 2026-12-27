import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { FilmStockId, PhotoSource } from '@prisma/client';
import { Transform, Type } from 'class-transformer';
import {
  IsDefined,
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

export class CreatePhotoDto {
  @ApiProperty({ example: 'DSCF1024.RAF', minLength: 1, maxLength: 255 })
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @MinLength(1)
  @MaxLength(255)
  displayName!: string;

  @ApiPropertyOptional({
    example: '35mm · f/2 · 1/250s · ISO 400',
    default: '',
  })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  exifSummary?: string;

  @ApiPropertyOptional({ example: '26.1 MP · 6240×4160', default: '' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  megapixelsText?: string;

  @ApiProperty({ enum: FilmStockId, example: FilmStockId.CLASSIC_NEG })
  @IsEnum(FilmStockId)
  filmStock!: FilmStockId;

  @ApiProperty({ type: FilmParamsDto })
  @IsDefined()
  @ValidateNested()
  @Type(() => FilmParamsDto)
  params!: FilmParamsDto;

  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  @IsOptional()
  @ValidateIf((_, value: unknown) => value !== null)
  @IsUUID()
  activeRecipeId?: string | null;

  @ApiPropertyOptional({ enum: PhotoSource, default: PhotoSource.IMPORTED })
  @IsOptional()
  @IsEnum(PhotoSource)
  source?: PhotoSource;

  @ApiProperty({
    example: '1AbCdEfGhIjKlMnOpQrStUvWxYz012345',
    description: 'Google Drive file ID of the uploaded original/RAW file',
  })
  @IsString()
  @MinLength(10)
  @MaxLength(128)
  originalDriveFileId!: string;

  @ApiProperty({ example: 'DSCF1024.RAF', minLength: 1, maxLength: 255 })
  @IsString()
  @MinLength(1)
  @MaxLength(255)
  originalFileName!: string;

  @ApiProperty({ example: 'image/x-fuji-raf', minLength: 1, maxLength: 128 })
  @IsString()
  @MinLength(1)
  @MaxLength(128)
  originalMimeType!: string;

  @ApiProperty({ example: 32505856, minimum: 1 })
  @IsInt()
  @Min(1)
  originalSizeBytes!: number;

  @ApiPropertyOptional({
    nullable: true,
    example: '1ZyXwVuTsRqPoNmLkJiHgFeDcBa987654',
    description: 'Google Drive file ID of the uploaded thumbnail',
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

  @ApiPropertyOptional({ example: 148200, minimum: 0, default: 0 })
  @IsOptional()
  @IsInt()
  @Min(0)
  thumbnailSizeBytes?: number;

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

  @ApiPropertyOptional({ example: 245000, minimum: 0, default: 0 })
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

  @ApiPropertyOptional({ example: 42000, minimum: 0, default: 0 })
  @IsOptional()
  @IsInt()
  @Min(0)
  subjectMaskSizeBytes?: number;
}
