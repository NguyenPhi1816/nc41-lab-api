import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import type { User } from '@prisma/client';

export class UserResponseDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ example: 'photographer@nc41lab.com' })
  email!: string;

  @ApiProperty({ example: 'Minh Nguyen' })
  displayName!: string;

  @ApiPropertyOptional({ nullable: true, example: null })
  avatarUrl!: string | null;

  @ApiProperty({ example: 524288000 })
  storageQuotaBytes!: number;

  @ApiProperty({ example: 0 })
  storageUsedBytes!: number;

  @ApiProperty()
  createdAt!: Date;

  @ApiProperty()
  updatedAt!: Date;

  static fromEntity(user: User): UserResponseDto {
    const dto = new UserResponseDto();
    dto.id = user.id;
    dto.email = user.email;
    dto.displayName = user.displayName;
    dto.avatarUrl = user.avatarUrl;
    dto.storageQuotaBytes = Number(user.storageQuotaBytes);
    dto.storageUsedBytes = Number(user.storageUsedBytes);
    dto.createdAt = user.createdAt;
    dto.updatedAt = user.updatedAt;
    return dto;
  }
}
