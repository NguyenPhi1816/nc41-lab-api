import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsOptional,
  IsUUID,
  ValidateNested,
} from 'class-validator';
import { CreateRecipeDto } from './create-recipe.dto';

export class SyncRecipeItemDto extends CreateRecipeDto {
  @ApiPropertyOptional({
    format: 'uuid',
    description: 'Optional existing client recipe UUID for idempotent sync',
  })
  @IsOptional()
  @IsUUID()
  id?: string;
}

export class SyncRecipesDto {
  @ApiProperty({ type: [SyncRecipeItemDto], maxItems: 100 })
  @IsArray()
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => SyncRecipeItemDto)
  recipes!: SyncRecipeItemDto[];
}
