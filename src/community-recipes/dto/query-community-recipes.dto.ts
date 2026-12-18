import { ApiPropertyOptional } from '@nestjs/swagger';
import { CommunityRecipeSource, FilmStockId } from '@prisma/client';
import { Transform, Type } from 'class-transformer';
import {
  IsBoolean,
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

export enum CommunityRecipeSort {
  POPULAR = 'popular',
  SOURCE_LIKES = 'source_likes',
  NEWEST = 'newest',
  NAME = 'name',
}

export class QueryCommunityRecipesDto {
  @ApiPropertyOptional({
    description: 'Search by recipe name, author, camera model, or tags',
    maxLength: 100,
  })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @MaxLength(100)
  q?: string;

  @ApiPropertyOptional({ enum: CommunityRecipeSource })
  @IsOptional()
  @IsEnum(CommunityRecipeSource)
  source?: CommunityRecipeSource;

  @ApiPropertyOptional({ enum: FilmStockId })
  @IsOptional()
  @IsEnum(FilmStockId)
  filmStock?: FilmStockId;

  @ApiPropertyOptional({
    description: 'Filter by sensor generation (e.g. X-Trans IV, X-Trans V)',
    maxLength: 40,
  })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @MaxLength(40)
  sensor?: string;

  @ApiPropertyOptional({
    description:
      'Filter by recommended lighting (e.g. Daylight, Golden Hour, Night, All-Day)',
    maxLength: 40,
  })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @MaxLength(40)
  lighting?: string;

  @ApiPropertyOptional({
    description: 'Filter by tag (e.g. warm, kodak, vintage, street, portrait)',
    maxLength: 40,
  })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim().toLowerCase() : value,
  )
  @IsString()
  @MaxLength(40)
  tag?: string;

  @ApiPropertyOptional({
    description: 'Filter featured recipes only',
    type: Boolean,
  })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) => {
    if (value === 'true' || value === true) return true;
    if (value === 'false' || value === false) return false;
    return value;
  })
  @IsBoolean()
  featured?: boolean;

  @ApiPropertyOptional({
    enum: CommunityRecipeSort,
    default: CommunityRecipeSort.POPULAR,
  })
  @IsOptional()
  @IsEnum(CommunityRecipeSort)
  sort?: CommunityRecipeSort = CommunityRecipeSort.POPULAR;

  @ApiPropertyOptional({ default: 1, minimum: 1, maximum: 500 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(500)
  page?: number = 1;

  @ApiPropertyOptional({ default: 24, minimum: 1, maximum: 100 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number = 24;
}
