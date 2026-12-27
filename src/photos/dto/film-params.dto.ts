import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsNumber,
  IsOptional,
  Max,
  Min,
  ValidateNested,
  registerDecorator,
  type ValidationArguments,
  type ValidationOptions,
} from 'class-validator';

export class SubjectPointDto {
  @ApiPropertyOptional({ example: 0.5 })
  @IsNumber()
  @Min(0)
  @Max(1)
  x!: number;

  @ApiPropertyOptional({ example: 0.5 })
  @IsNumber()
  @Min(0)
  @Max(1)
  y!: number;

  @ApiPropertyOptional({ example: 1 })
  @IsNumber()
  @IsIn([0, 1])
  label!: number;
}

function isSafeParamPrimitiveOrObject(value: unknown, depth = 0): boolean {
  if (depth > 2) {
    return false;
  }
  if (typeof value === 'number') {
    return Number.isFinite(value);
  }
  if (typeof value === 'string') {
    return value.length <= 128;
  }
  if (typeof value === 'boolean') {
    return true;
  }
  if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
    const entries = Object.entries(value as Record<string, unknown>);
    if (entries.length > 20) {
      return false;
    }
    return entries.every(
      ([key, val]) =>
        key !== '__proto__' &&
        key !== 'constructor' &&
        key !== 'prototype' &&
        key.length <= 64 &&
        isSafeParamPrimitiveOrObject(val, depth + 1),
    );
  }
  return false;
}

function IsFilmParamValue(validationOptions?: ValidationOptions) {
  return (object: object, propertyName: string): void => {
    registerDecorator({
      name: 'isFilmParamValue',
      target: object.constructor,
      propertyName,
      options: validationOptions,
      validator: {
        validate(value: unknown): boolean {
          return isSafeParamPrimitiveOrObject(value);
        },
        defaultMessage(args: ValidationArguments): string {
          return `${args.property} must be a valid film parameter value`;
        },
      },
    });
  };
}

export class FilmParamsDto {
  @ApiPropertyOptional({ example: 'CLASSIC_NEG' })
  @IsOptional()
  @IsFilmParamValue()
  filmStock?: string;

  @ApiPropertyOptional({ example: 0 })
  @IsOptional()
  @IsFilmParamValue()
  exposure?: number | Record<string, unknown>;

  @ApiPropertyOptional({ example: 0 })
  @IsOptional()
  @IsNumber()
  exposureEv?: number;

  @ApiPropertyOptional({ example: 'DR100' })
  @IsOptional()
  @IsFilmParamValue()
  dynamicRange?: string | number | Record<string, unknown>;

  @ApiPropertyOptional({ example: { highlight: 0, shadow: 0 } })
  @IsOptional()
  @IsFilmParamValue()
  tone?: number | Record<string, unknown>;

  @ApiPropertyOptional({ example: 0 })
  @IsOptional()
  @IsNumber()
  highlightTone?: number;

  @ApiPropertyOptional({ example: 0 })
  @IsOptional()
  @IsNumber()
  shadowTone?: number;

  @ApiPropertyOptional({ example: 1 })
  @IsOptional()
  @IsFilmParamValue()
  color?: number | Record<string, unknown>;

  @ApiPropertyOptional({ example: 'OFF' })
  @IsOptional()
  @IsFilmParamValue()
  colorChromeEffect?: string | number | Record<string, unknown>;

  @ApiPropertyOptional({ example: 'OFF' })
  @IsOptional()
  @IsFilmParamValue()
  colorChromeBlue?: string | number | Record<string, unknown>;

  @ApiPropertyOptional({
    example: { mode: 'AUTO', kelvin: 5500, shiftRed: 2, shiftBlue: -3 },
  })
  @IsOptional()
  @IsFilmParamValue()
  wb?: string | number | Record<string, unknown>;

  @ApiPropertyOptional({ example: 'AUTO' })
  @IsOptional()
  @IsFilmParamValue()
  wbMode?: string;

  @ApiPropertyOptional({ example: 5500 })
  @IsOptional()
  @IsNumber()
  wbKelvin?: number;

  @ApiPropertyOptional({ example: 0 })
  @IsOptional()
  @IsNumber()
  wbShiftRed?: number;

  @ApiPropertyOptional({ example: 0 })
  @IsOptional()
  @IsNumber()
  wbShiftBlue?: number;

  @ApiPropertyOptional({ example: 1.0 })
  @IsOptional()
  @IsNumber()
  wbWhiteR?: number;

  @ApiPropertyOptional({ example: 1.0 })
  @IsOptional()
  @IsNumber()
  wbWhiteG?: number;

  @ApiPropertyOptional({ example: 1.0 })
  @IsOptional()
  @IsNumber()
  wbWhiteB?: number;

  @ApiPropertyOptional({ example: 1.0 })
  @IsOptional()
  @IsNumber()
  wbAmbR?: number;

  @ApiPropertyOptional({ example: 1.0 })
  @IsOptional()
  @IsNumber()
  wbAmbG?: number;

  @ApiPropertyOptional({ example: 1.0 })
  @IsOptional()
  @IsNumber()
  wbAmbB?: number;

  @ApiPropertyOptional({ example: 0 })
  @IsOptional()
  @IsNumber()
  clarity?: number;

  @ApiPropertyOptional({ example: 0 })
  @IsOptional()
  @IsNumber()
  sharpness?: number;

  @ApiPropertyOptional({ example: 0 })
  @IsOptional()
  @IsNumber()
  noiseReduction?: number;

  @ApiPropertyOptional({ example: 'WEAK' })
  @IsOptional()
  @IsFilmParamValue()
  grain?: string | number;

  @ApiPropertyOptional({ example: 'SMALL' })
  @IsOptional()
  @IsFilmParamValue()
  grainSize?: string | number;

  @ApiPropertyOptional({ example: 1.0 })
  @IsOptional()
  @IsNumber()
  lutStrength?: number;

  @ApiPropertyOptional({ example: true })
  @IsOptional()
  @IsBoolean()
  lutExpectsSrgb?: boolean;

  @ApiPropertyOptional({ example: 0 })
  @IsOptional()
  @IsNumber()
  @Min(-2)
  @Max(2)
  subjectExposureEv?: number;

  @ApiPropertyOptional({ example: 0 })
  @IsOptional()
  @IsNumber()
  @Min(-2)
  @Max(2)
  backgroundExposureEv?: number;

  @ApiPropertyOptional({ type: [SubjectPointDto] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(32)
  @ValidateNested({ each: true })
  @Type(() => SubjectPointDto)
  subjectPoints?: SubjectPointDto[];

  @ApiPropertyOptional({ example: true })
  @IsOptional()
  @IsBoolean()
  subjectAutoMask?: boolean;

  @ApiPropertyOptional({
    type: [Object],
    description: 'Lightroom-style local mask layers (up to 8)',
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(8)
  masks?: Record<string, unknown>[];
}
