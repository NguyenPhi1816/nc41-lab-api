import { ApiProperty } from '@nestjs/swagger';
import { IsIn, IsInt, Min } from 'class-validator';

export const MEDIA_PURPOSES = ['original', 'thumbnail'] as const;
export type MediaPurpose = (typeof MEDIA_PURPOSES)[number];

export const CLOUDINARY_RESOURCE_TYPES = ['image', 'raw'] as const;
export type CloudinaryResourceType = (typeof CLOUDINARY_RESOURCE_TYPES)[number];

export class UploadSignatureDto {
  @ApiProperty({ enum: MEDIA_PURPOSES, example: 'original' })
  @IsIn(MEDIA_PURPOSES)
  purpose!: MediaPurpose;

  @ApiProperty({ enum: CLOUDINARY_RESOURCE_TYPES, example: 'raw' })
  @IsIn(CLOUDINARY_RESOURCE_TYPES)
  resourceType!: CloudinaryResourceType;

  @ApiProperty({ example: 24576000, minimum: 1 })
  @IsInt()
  @Min(1)
  fileSizeBytes!: number;
}

export class UploadSignatureResponseDto {
  @ApiProperty({ example: 'nc41-cloud' })
  cloudName!: string;

  @ApiProperty({ example: '123456789012345' })
  apiKey!: string;

  @ApiProperty({ example: 1734000000 })
  timestamp!: number;

  @ApiProperty({ example: 'a1b2c3d4e5f6...' })
  signature!: string;

  @ApiProperty({ example: 'nc41-lab/uuid/originals' })
  folder!: string;

  @ApiProperty({ enum: CLOUDINARY_RESOURCE_TYPES, example: 'raw' })
  resourceType!: CloudinaryResourceType;
}
