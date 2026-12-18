import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsOptional,
  IsString,
  IsUrl,
  MaxLength,
  MinLength,
} from 'class-validator';
import { CreateRecipeDto } from '../../recipes/dto/create-recipe.dto';

export class CreateCommunityRecipeDto extends CreateRecipeDto {
  @ApiPropertyOptional({
    example:
      'Warm everyday film look inspired by classic daylight negative stocks.',
    maxLength: 300,
  })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @MaxLength(300)
  summary?: string;

  @ApiPropertyOptional({
    description:
      'Original creator or photographer credit (defaults to signed-in user displayName)',
    maxLength: 80,
  })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @MinLength(1)
  @MaxLength(80)
  authorName?: string;

  @ApiPropertyOptional({
    description: 'Optional reference URL (http or https only)',
    example: 'https://fujixweekly.com/',
    maxLength: 500,
  })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsUrl({
    protocols: ['http', 'https'],
    require_protocol: true,
    require_tld: true,
  })
  @MaxLength(500)
  sourceUrl?: string;

  @ApiPropertyOptional({ example: 'X-Trans V', maxLength: 40 })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @MaxLength(40)
  sensor?: string;

  @ApiPropertyOptional({ example: 'X100VI', maxLength: 60 })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @MaxLength(60)
  cameraModel?: string;

  @ApiPropertyOptional({
    example: ['warm', 'street', 'vintage'],
    maxItems: 8,
    type: [String],
  })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    Array.isArray(value)
      ? value
          .filter((item): item is string => typeof item === 'string')
          .map((item) => item.trim().toLowerCase())
          .filter((item) => item.length > 0)
      : value,
  )
  @IsArray()
  @ArrayMaxSize(8)
  @IsString({ each: true })
  @MaxLength(32, { each: true })
  tags?: string[];

  @ApiPropertyOptional({ example: 'Daylight', maxLength: 40 })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @MaxLength(40)
  lighting?: string;

  @ApiPropertyOptional({ example: 'DR-Auto', maxLength: 40 })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @MaxLength(40)
  sourceDynamicRangeLabel?: string;

  @ApiPropertyOptional({ example: 'Daylight', maxLength: 60 })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @MaxLength(60)
  sourceWbLabel?: string;

  @ApiPropertyOptional({ example: '+1/3 to +2/3', maxLength: 80 })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @MaxLength(80)
  sourceExposureNote?: string;

  @ApiPropertyOptional({ example: 'Auto, up to ISO 6400', maxLength: 120 })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @MaxLength(120)
  sourceIsoNote?: string;
}
