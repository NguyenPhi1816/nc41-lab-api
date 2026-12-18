import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  DynamicRangeMode,
  EffectStrength,
  FilmStockId,
  GrainMode,
  GrainSizeMode,
  WhiteBalanceMode,
} from '@prisma/client';
import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsEnum,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';

export class CreateRecipeDto {
  @ApiProperty({
    example: 'Kodak Portra 400 Warm',
    minLength: 1,
    maxLength: 120,
  })
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  name!: string;

  @ApiProperty({ enum: FilmStockId, example: FilmStockId.CLASSIC_CHROME })
  @IsEnum(FilmStockId)
  filmStock!: FilmStockId;

  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @IsBoolean()
  includeExposure?: boolean;

  @ApiPropertyOptional({ default: 0, minimum: -3.0, maximum: 3.0 })
  @IsOptional()
  @IsNumber()
  @Min(-3.0)
  @Max(3.0)
  exposureEv?: number;

  @ApiPropertyOptional({
    enum: DynamicRangeMode,
    default: DynamicRangeMode.DR100,
  })
  @IsOptional()
  @IsEnum(DynamicRangeMode)
  dynamicRange?: DynamicRangeMode;

  @ApiPropertyOptional({ default: 0, minimum: -2.0, maximum: 4.0 })
  @IsOptional()
  @IsNumber()
  @Min(-2.0)
  @Max(4.0)
  highlightTone?: number;

  @ApiPropertyOptional({ default: 0, minimum: -2.0, maximum: 4.0 })
  @IsOptional()
  @IsNumber()
  @Min(-2.0)
  @Max(4.0)
  shadowTone?: number;

  @ApiPropertyOptional({ default: 0, minimum: -4, maximum: 4 })
  @IsOptional()
  @IsNumber()
  @Min(-4)
  @Max(4)
  color?: number;

  @ApiPropertyOptional({
    enum: EffectStrength,
    default: EffectStrength.OFF,
  })
  @IsOptional()
  @IsEnum(EffectStrength)
  colorChromeEffect?: EffectStrength;

  @ApiPropertyOptional({
    enum: EffectStrength,
    default: EffectStrength.OFF,
  })
  @IsOptional()
  @IsEnum(EffectStrength)
  colorChromeBlue?: EffectStrength;

  @ApiPropertyOptional({
    enum: WhiteBalanceMode,
    default: WhiteBalanceMode.AUTO,
  })
  @IsOptional()
  @IsEnum(WhiteBalanceMode)
  wbMode?: WhiteBalanceMode;

  @ApiPropertyOptional({ default: 5500, minimum: 2500, maximum: 10000 })
  @IsOptional()
  @IsInt()
  @Min(2500)
  @Max(10000)
  wbKelvin?: number;

  @ApiPropertyOptional({ default: 0, minimum: -9, maximum: 9 })
  @IsOptional()
  @IsInt()
  @Min(-9)
  @Max(9)
  wbShiftRed?: number;

  @ApiPropertyOptional({ default: 0, minimum: -9, maximum: 9 })
  @IsOptional()
  @IsInt()
  @Min(-9)
  @Max(9)
  wbShiftBlue?: number;

  @ApiPropertyOptional({ default: 0, minimum: -5, maximum: 5 })
  @IsOptional()
  @IsNumber()
  @Min(-5)
  @Max(5)
  clarity?: number;

  @ApiPropertyOptional({ default: 0, minimum: -4, maximum: 4 })
  @IsOptional()
  @IsNumber()
  @Min(-4)
  @Max(4)
  sharpness?: number;

  @ApiPropertyOptional({ default: 0, minimum: -4, maximum: 4 })
  @IsOptional()
  @IsNumber()
  @Min(-4)
  @Max(4)
  noiseReduction?: number;

  @ApiPropertyOptional({ enum: GrainMode, default: GrainMode.OFF })
  @IsOptional()
  @IsEnum(GrainMode)
  grain?: GrainMode;

  @ApiPropertyOptional({ enum: GrainSizeMode, default: GrainSizeMode.SMALL })
  @IsOptional()
  @IsEnum(GrainSizeMode)
  grainSize?: GrainSizeMode;
}
