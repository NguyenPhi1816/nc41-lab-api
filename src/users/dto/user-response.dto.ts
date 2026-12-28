import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import type { User } from '@prisma/client';

export class UserResponseDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ example: '10769150350006150715113082367' })
  googleId!: string;

  @ApiProperty({ example: 'photographer@gmail.com' })
  email!: string;

  @ApiProperty({ example: 'Minh Nguyen' })
  displayName!: string;

  @ApiPropertyOptional({
    nullable: true,
    example: 'https://lh3.googleusercontent.com/...',
  })
  avatarUrl!: string | null;

  @ApiPropertyOptional({ nullable: true })
  driveRootFolderId!: string | null;

  @ApiPropertyOptional({ nullable: true })
  driveOriginalsFolderId!: string | null;

  @ApiPropertyOptional({ nullable: true })
  driveThumbnailsFolderId!: string | null;

  @ApiPropertyOptional({ nullable: true })
  driveRetouchFolderId!: string | null;

  @ApiProperty({
    example: true,
    description:
      'Whether the backend has a stored encrypted Google refresh token for automatic Drive access without reconnecting',
  })
  driveConnected!: boolean;

  @ApiProperty({
    example: 0,
    description: 'Total bytes stored by NC41 Lab in the user Google Drive',
  })
  storageUsedBytes!: number;

  @ApiProperty()
  createdAt!: Date;

  @ApiProperty()
  updatedAt!: Date;

  static fromEntity(user: User): UserResponseDto {
    const dto = new UserResponseDto();
    dto.id = user.id;
    dto.googleId = user.googleId;
    dto.email = user.email;
    dto.displayName = user.displayName;
    dto.avatarUrl = user.avatarUrl;
    dto.driveRootFolderId = user.driveRootFolderId;
    dto.driveOriginalsFolderId = user.driveOriginalsFolderId;
    dto.driveThumbnailsFolderId = user.driveThumbnailsFolderId;
    dto.driveRetouchFolderId = user.driveRetouchFolderId;
    dto.driveConnected = Boolean(user.googleRefreshTokenEncrypted);
    dto.storageUsedBytes = Number(user.storageUsedBytes);
    dto.createdAt = user.createdAt;
    dto.updatedAt = user.updatedAt;
    return dto;
  }
}
