import { ApiPropertyOptional } from '@nestjs/swagger';
import { FilmStockId } from '@prisma/client';
import { Transform, Type } from 'class-transformer';
import {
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
      'Must be true after explicit user confirmation when replacing or removing an existing Google Drive thumbnail',
  })
  @IsOptional()
  @IsBoolean()
  confirmReplaceThumbnail?: boolean;
}
