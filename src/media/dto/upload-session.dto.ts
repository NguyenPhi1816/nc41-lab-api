import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsIn,
  IsInt,
  IsString,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';

export const MEDIA_PURPOSES = [
  'original',
  'thumbnail',
  'retouch',
  'subject_mask',
] as const;
export type MediaPurpose = (typeof MEDIA_PURPOSES)[number];

export class UploadSessionDto {
  @ApiProperty({ enum: MEDIA_PURPOSES, example: 'original' })
  @IsIn(MEDIA_PURPOSES)
  purpose!: MediaPurpose;

  @ApiProperty({ example: 'DSCF1024.RAF', minLength: 1, maxLength: 255 })
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @MinLength(1)
  @MaxLength(255)
  fileName!: string;

  @ApiProperty({ example: 'image/x-fuji-raf', minLength: 1, maxLength: 128 })
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @MinLength(1)
  @MaxLength(128)
  mimeType!: string;

  @ApiProperty({ example: 24576000, minimum: 1 })
  @IsInt()
  @Min(1)
  fileSizeBytes!: number;
}

export class UploadSessionResponseDto {
  @ApiProperty({
    description:
      'Google Drive Resumable Upload URL — PUT raw file bytes directly from the browser',
  })
  uploadUrl!: string;

  @ApiProperty({ example: '1AbCdEfGhIjKlMnOpQrStUvWxYz' })
  folderId!: string;

  @ApiProperty({ enum: MEDIA_PURPOSES, example: 'original' })
  purpose!: MediaPurpose;

  @ApiProperty({ example: 'DSCF1024.RAF' })
  fileName!: string;

  @ApiProperty({ example: 'image/x-fuji-raf' })
  mimeType!: string;
}

export class DriveFoldersResponseDto {
  @ApiProperty()
  rootFolderId!: string;

  @ApiProperty()
  originalsFolderId!: string;

  @ApiProperty()
  thumbnailsFolderId!: string;

  @ApiProperty()
  retouchFolderId!: string;
}

export class DriveQuotaResponseDto {
  @ApiPropertyOptional({ nullable: true, example: 16106127360 })
  limitBytes!: number | null;

  @ApiProperty({ example: 123456789 })
  usageBytes!: number;

  @ApiProperty({ example: 100000000 })
  usageInDriveBytes!: number;

  @ApiProperty({ example: 0 })
  usageInDriveTrashBytes!: number;

  @ApiProperty({ example: false })
  unlimited!: boolean;

  @ApiProperty({ example: 52428800 })
  nc41UsedBytes!: number;
}
