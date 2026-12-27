import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

export class VisionWarmupResponseDto {
  @ApiProperty({ example: true })
  ok!: boolean;

  @ApiProperty({ example: 'ok' })
  status!: string;
}

export class InpaintOptionsDto {
  @ApiPropertyOptional({
    example: 'generative',
    enum: ['generative'],
    description:
      'Deprecated selector retained for compatibility; object removal always uses FLUX.1 Fill on L40S',
  })
  @IsOptional()
  @IsIn(['generative'])
  mode?: 'generative';

  @ApiPropertyOptional({ example: 10, minimum: 0, maximum: 32 })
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
    description: 'Optional short prompt passed to FLUX.1 Fill',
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
