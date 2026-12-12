import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, IsOptional, IsString, MaxLength } from 'class-validator';

export class RefreshTokenDto {
  @ApiPropertyOptional({
    description: 'Refresh token (optional when sent via HttpOnly cookie)',
  })
  @IsOptional()
  @IsString()
  @MaxLength(2048)
  refreshToken?: string;

  @ApiPropertyOptional({
    description: 'Persist rotated refresh token in an HttpOnly cookie',
  })
  @IsOptional()
  @IsBoolean()
  useCookie?: boolean;
}
