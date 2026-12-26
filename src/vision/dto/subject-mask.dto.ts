import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';

export class VisionPromptPointDto {
  @ApiProperty({ example: 0.5, minimum: 0, maximum: 1 })
  @IsNumber()
  @Min(0)
  @Max(1)
  x!: number;

  @ApiProperty({ example: 0.5, minimum: 0, maximum: 1 })
  @IsNumber()
  @Min(0)
  @Max(1)
  y!: number;

  @ApiProperty({ example: 1, enum: [0, 1] })
  @IsNumber()
  @IsIn([0, 1])
  label!: number;
}

export class EncodeSubjectMaskOptionsDto {
  @ApiPropertyOptional({ type: [VisionPromptPointDto] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(32)
  @ValidateNested({ each: true })
  @Type(() => VisionPromptPointDto)
  restorePoints?: VisionPromptPointDto[];

  @ApiPropertyOptional({ example: true })
  @IsOptional()
  @IsBoolean()
  useAutoMaskBase?: boolean;

  @ApiPropertyOptional({ example: false })
  @IsOptional()
  @IsBoolean()
  preferWholeObject?: boolean;
}

export class DecodeSubjectMaskDto {
  @ApiProperty({ example: '8a3f92c1...' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(128)
  embeddingId!: string;

  @ApiProperty({ type: [VisionPromptPointDto] })
  @IsArray()
  @ArrayMaxSize(32)
  @ValidateNested({ each: true })
  @Type(() => VisionPromptPointDto)
  points!: VisionPromptPointDto[];

  @ApiPropertyOptional({ example: false })
  @IsOptional()
  @IsBoolean()
  preferWholeObject?: boolean;

  @ApiPropertyOptional({ example: true })
  @IsOptional()
  @IsBoolean()
  useAutoMaskBase?: boolean;
}

export class SubjectBoundingBoxDto {
  @ApiProperty({ example: 0.2 })
  x!: number;

  @ApiProperty({ example: 0.1 })
  y!: number;

  @ApiProperty({ example: 0.5 })
  w!: number;

  @ApiProperty({ example: 0.7 })
  h!: number;
}

export class VisionWarmupResponseDto {
  @ApiProperty({ example: true })
  ok!: boolean;

  @ApiProperty({ example: 'ok' })
  status!: string;
}

export class VisionEncodeResponseDto {
  @ApiProperty()
  embeddingId!: string;

  @ApiProperty({ example: 1024 })
  width!: number;

  @ApiProperty({ example: 683 })
  height!: number;

  @ApiProperty({ description: '8-bit grayscale PNG mask encoded as base64' })
  maskPngBase64!: string;

  @ApiProperty({ example: 0.94 })
  score!: number;

  @ApiPropertyOptional({ type: SubjectBoundingBoxDto, nullable: true })
  bbox!: SubjectBoundingBoxDto | null;

  @ApiProperty({ example: 320 })
  encodeMs!: number;

  @ApiProperty({ example: 0 })
  decodeMs!: number;

  @ApiProperty({ example: true })
  usedAutoMask!: boolean;
}

export class VisionDecodeResponseDto {
  @ApiProperty()
  embeddingId!: string;

  @ApiProperty({ example: 1024 })
  width!: number;

  @ApiProperty({ example: 683 })
  height!: number;

  @ApiProperty({ description: '8-bit grayscale PNG mask encoded as base64' })
  maskPngBase64!: string;

  @ApiProperty({ example: 0.96 })
  score!: number;

  @ApiPropertyOptional({ type: SubjectBoundingBoxDto, nullable: true })
  bbox!: SubjectBoundingBoxDto | null;

  @ApiProperty({ example: 22 })
  decodeMs!: number;

  @ApiProperty({ example: false })
  usedAutoMask!: boolean;
}

export class InpaintOptionsDto {
  @ApiPropertyOptional({
    example: 'fast',
    enum: ['fast', 'generative'],
    description:
      'fast = LaMa on T4 (default), generative = FLUX.1 Fill on L40S for complex object removal',
  })
  @IsOptional()
  @IsIn(['fast', 'generative'])
  mode?: 'fast' | 'generative';

  @ApiPropertyOptional({ example: 6, minimum: 0, maximum: 32 })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(32)
  dilatePx?: number;

  @ApiPropertyOptional({ example: 8, minimum: 0, maximum: 32 })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(32)
  featherPx?: number;

  @ApiPropertyOptional({
    description:
      'Optional short prompt used only when mode is "generative" (FLUX.1 Fill)',
    maxLength: 300,
  })
  @IsOptional()
  @IsString()
  @MaxLength(300)
  prompt?: string;
}

export class VisionInpaintResponseDto {
  @ApiProperty({ example: 120 })
  x!: number;

  @ApiProperty({ example: 80 })
  y!: number;

  @ApiProperty({ example: 320 })
  width!: number;

  @ApiProperty({ example: 240 })
  height!: number;

  @ApiProperty({ example: 1536 })
  imageWidth!: number;

  @ApiProperty({ example: 1024 })
  imageHeight!: number;

  @ApiProperty({
    description:
      'Tight 8-bit RGBA PNG patch (RGB = sRGB inpainted pixels, A = soft feather alpha) encoded as base64',
  })
  patchPngBase64!: string;

  @ApiProperty({ example: 280 })
  inpaintMs!: number;
}
