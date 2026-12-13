import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
} from 'class-validator';

export class ImportDriveFileDto {
  @ApiProperty({
    example: '1AbCdEfGhIjKlMnOpQrStUvWxYz012345',
    minLength: 10,
    maxLength: 128,
    description:
      'Google Drive file ID selected by the user via Google Picker',
  })
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @MinLength(10)
  @MaxLength(128)
  sourceFileId!: string;

  @ApiPropertyOptional({
    example: 'DSCF1024.RAF',
    minLength: 1,
    maxLength: 255,
    description:
      'Optional custom file name for the copied original inside NC41 Lab/originals (defaults to the picked Drive file name)',
  })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @MinLength(1)
  @MaxLength(255)
  fileName?: string;
}

export class ImportDriveFileResponseDto {
  @ApiProperty({
    example: '1CopiedOriginalDriveFileId9876543',
    description:
      'Newly created Google Drive file ID copied into NC41 Lab/originals (use as originalDriveFileId in POST /photos)',
  })
  driveFileId!: string;

  @ApiProperty({
    example: '1AbCdEfGhIjKlMnOpQrStUvWxYz012345',
    description:
      'Source Google Drive file ID that was copied (resolved target ID if a Drive shortcut was picked)',
  })
  sourceFileId!: string;

  @ApiProperty({
    example: '1OriginalsFolderId1234567890',
    description: 'NC41 Lab/originals Google Drive folder ID',
  })
  folderId!: string;

  @ApiProperty({ example: 'DSCF1024.RAF' })
  fileName!: string;

  @ApiProperty({ example: 'image/x-fuji-raf' })
  mimeType!: string;

  @ApiProperty({ example: 32505856 })
  fileSizeBytes!: number;

  @ApiProperty({
    example: '/api/v1/media/drive/files/1CopiedOriginalDriveFileId9876543',
    description:
      'Authenticated streaming endpoint path to fetch the copied original for decoding, EXIF extraction, and thumbnail generation',
  })
  downloadPath!: string;
}
