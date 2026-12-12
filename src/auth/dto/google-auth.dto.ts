import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';

export class GoogleAuthDto {
  @ApiProperty({
    description:
      'Google OAuth 2.0 access token obtained client-side via Sign in with Google (must include openid, email, profile, and drive.file scopes)',
  })
  @IsString()
  @MinLength(20)
  @MaxLength(4096)
  googleAccessToken!: string;

  @ApiPropertyOptional({
    default: false,
    description:
      'Set NC41 Lab refresh token in an HttpOnly cookie in addition to JSON response',
  })
  @IsOptional()
  @IsBoolean()
  useCookie?: boolean;
}
