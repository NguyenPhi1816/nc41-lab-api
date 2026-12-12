import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { FilmStockId, PhotoSource } from '@prisma/client';
import { Transform, Type } from 'class-transformer';
import {
  IsDefined,
  IsEnum,
  IsIn,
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
import {
  CLOUDINARY_RESOURCE_TYPES,
  type CloudinaryResourceType,
} from '../../media/dto/upload-signature.dto';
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

  @ApiPropertyOptional({ example: '35mm · f/2 · 1/250s · ISO 400', default: '' })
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

  @ApiProperty({ example: 'nc41-lab/<userId>/originals/dscf1024' })
  @IsString()
  @MinLength(1)
  @MaxLength(512)
  originalPublicId!: string;

  @ApiProperty({
    example:
      'https://res.cloudinary.com/demo/raw/upload/v1/nc41-lab/user/originals/dscf1024.raf',
  })
  @IsString()
  @MinLength(1)
  @MaxLength(2048)
  originalUrl!: string;

  @ApiProperty({ enum: CLOUDINARY_RESOURCE_TYPES, example: 'raw' })
  @IsIn(CLOUDINARY_RESOURCE_TYPES)
  originalResourceType!: CloudinaryResourceType;

  @ApiProperty({ example: 32505856, minimum: 1 })
  @IsInt()
  @Min(1)
  originalSizeBytes!: number;

  @ApiPropertyOptional({
    nullable: true,
    example: 'nc41-lab/<userId>/thumbnails/dscf1024_thumb',
  })
  @IsOptional()
  @ValidateIf((_, value: unknown) => value !== null)
  @IsString()
  @MinLength(1)
  @MaxLength(512)
  thumbnailPublicId?: string | null;

  @ApiPropertyOptional({
    nullable: true,
    example:
      'https://res.cloudinary.com/demo/image/upload/v1/nc41-lab/user/thumbnails/dscf1024_thumb.jpg',
  })
  @IsOptional()
  @ValidateIf((_, value: unknown) => value !== null)
  @IsString()
  @MinLength(1)
  @MaxLength(2048)
  thumbnailUrl?: string | null;

  @ApiPropertyOptional({ example: 148200, minimum: 0, default: 0 })
  @IsOptional()
  @IsInt()
  @Min(0)
  thumbnailSizeBytes?: number;
}
