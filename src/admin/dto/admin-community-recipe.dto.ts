import { ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { CommunityRecipeSource, CommunityRecipeStatus } from '@prisma/client';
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
import { CreateCommunityRecipeDto } from '../../community-recipes/dto/create-community-recipe.dto';
import { QueryCommunityRecipesDto } from '../../community-recipes/dto/query-community-recipes.dto';

export class AdminQueryCommunityRecipesDto extends QueryCommunityRecipesDto {
  @ApiPropertyOptional({
    enum: CommunityRecipeStatus,
    description: 'Filter by status (omit to list all statuses)',
  })
  @IsOptional()
  @IsEnum(CommunityRecipeStatus)
  status?: CommunityRecipeStatus;
}

export class AdminCreateCommunityRecipeDto extends CreateCommunityRecipeDto {
  @ApiPropertyOptional({
    enum: CommunityRecipeSource,
    default: CommunityRecipeSource.COMMUNITY,
  })
  @IsOptional()
  @IsEnum(CommunityRecipeSource)
  source?: CommunityRecipeSource;

  @ApiPropertyOptional({ example: 'NC41 Community', maxLength: 60 })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @MaxLength(60)
  sourceName?: string;

  @ApiPropertyOptional({
    enum: CommunityRecipeStatus,
    default: CommunityRecipeStatus.PUBLISHED,
  })
  @IsOptional()
  @IsEnum(CommunityRecipeStatus)
  status?: CommunityRecipeStatus;

  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @IsBoolean()
  featured?: boolean;

  @ApiPropertyOptional({ default: 0, minimum: 0, maximum: 1000000 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(1000000)
  sourceLikesCount?: number;
}

export class AdminUpdateCommunityRecipeDto extends PartialType(
  AdminCreateCommunityRecipeDto,
) {
  @ApiPropertyOptional({
    nullable: true,
    example: '/public/community-previews/recipe-id.jpg',
    maxLength: 500,
  })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @MaxLength(500)
  previewImageUrl?: string | null;

  @ApiPropertyOptional({
    nullable: true,
    example: '/public/community-previews/recipe-id-thumb.jpg',
    maxLength: 500,
  })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @MaxLength(500)
  previewThumbUrl?: string | null;
}
