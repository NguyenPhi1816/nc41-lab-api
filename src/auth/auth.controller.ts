import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  HttpCode,
  HttpStatus,
  Patch,
  Post,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  ApiBearerAuth,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import type { CookieOptions, Request, Response } from 'express';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import type { AuthenticatedUser } from '../common/interfaces/authenticated-user.interface';
import { UserResponseDto } from '../users/dto/user-response.dto';
import {
  AuthService,
  type AuthTokensResponse,
  type GoogleClientConfigResponse,
} from './auth.service';
import { GoogleAuthDto } from './dto/google-auth.dto';
import { LogoutDto } from './dto/logout.dto';
import { RefreshTokenDto } from './dto/refresh-token.dto';
import { UpdateProfileDto } from './dto/update-profile.dto';

const REFRESH_COOKIE_NAME = 'nc41_refresh_token';

@ApiTags('Auth (Google Sign-In)')
@Controller('auth')
export class AuthController {
  constructor(
    private readonly authService: AuthService,
    private readonly configService: ConfigService,
  ) {}

  @Get('google/config')
  @ApiOperation({
    summary:
      'Get public Google OAuth Client ID and required scopes for client-side Sign in with Google',
  })
  @ApiOkResponse({
    description: 'Public Google sign-in configuration',
  })
  getGoogleConfig(): GoogleClientConfigResponse {
    return this.authService.getGoogleClientConfig();
  }

  @Post('google')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Register or sign in exclusively with Google and automatically link NC41 Lab Drive folders',
  })
  @ApiOkResponse({ description: 'Authenticated and NC41 Lab tokens issued' })
  async signInWithGoogle(
    @Body() dto: GoogleAuthDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<AuthTokensResponse> {
    const result = await this.authService.signInWithGoogle(
      dto,
      req.headers['user-agent'],
    );
    if (dto.useCookie) {
      this.setRefreshCookie(res, result.refreshToken);
    }
    return result;
  }

  @Post('refresh')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Rotate refresh token and issue a new token pair' })
  @ApiOkResponse({ description: 'New access and refresh tokens issued' })
  async refresh(
    @Body() dto: RefreshTokenDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<AuthTokensResponse> {
    const cookieToken = this.getRefreshCookie(req);
    const usedCookie = !dto.refreshToken && Boolean(cookieToken);

    if (usedCookie) {
      this.assertTrustedOrigin(req);
    }

    const token = dto.refreshToken ?? cookieToken ?? '';
    const result = await this.authService.refresh(
      token,
      req.headers['user-agent'],
    );

    if (dto.useCookie || usedCookie) {
      this.setRefreshCookie(res, result.refreshToken);
    }
    return result;
  }

  @Post('logout')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Revoke the current refresh token' })
  @ApiOkResponse({ description: 'Refresh token revoked' })
  async logout(
    @Body() dto: LogoutDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<{ success: true }> {
    const cookieToken = this.getRefreshCookie(req);
    const usedCookie = !dto.refreshToken && Boolean(cookieToken);

    if (usedCookie) {
      this.assertTrustedOrigin(req);
    }

    const token = dto.refreshToken ?? cookieToken;
    const result = await this.authService.logout(token);
    if (cookieToken) {
      this.clearRefreshCookie(res);
    }
    return result;
  }

  @Get('google/drive-token')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth('access-token')
  @ApiOperation({
    summary:
      'Get a fresh short-lived Google Drive access token (auto-refreshed from encrypted server-side refresh token) for Google Picker or direct Drive uploads',
  })
  @ApiOkResponse({ description: 'Fresh Google Drive access token' })
  async getDriveAccessToken(
    @CurrentUser() user: AuthenticatedUser,
    @Res({ passthrough: true }) res: Response,
  ) {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    res.setHeader('Pragma', 'no-cache');
    return this.authService.getDriveAccessToken(user.id);
  }

  @Post('google/disconnect')
  @HttpCode(HttpStatus.OK)
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth('access-token')
  @ApiOperation({
    summary:
      'Disconnect persistent Google Drive access and clear stored encrypted refresh token',
  })
  @ApiOkResponse({ description: 'Google Drive refresh token cleared' })
  async disconnectDrive(
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<{ disconnected: true }> {
    return this.authService.disconnectDrive(user.id);
  }

  @Get('me')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth('access-token')
  @ApiOperation({
    summary:
      'Get authenticated user profile, linked Google Drive folders, and NC41 Lab storage usage',
  })
  @ApiOkResponse({ type: UserResponseDto })
  async getMe(
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<UserResponseDto> {
    return this.authService.getMe(user.id);
  }

  @Patch('me')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth('access-token')
  @ApiOperation({ summary: 'Update displayName or avatarUrl' })
  @ApiOkResponse({ type: UserResponseDto })
  async updateMe(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: UpdateProfileDto,
  ): Promise<UserResponseDto> {
    return this.authService.updateMe(user.id, dto);
  }

  private getRefreshCookieOptions(): CookieOptions & { partitioned?: boolean } {
    const isProduction =
      this.configService.get<string>('nodeEnv') === 'production';

    return {
      httpOnly: true,
      secure: isProduction,
      sameSite: isProduction ? 'none' : 'lax',
      partitioned: isProduction ? true : undefined,
      path: '/api/v1/auth',
      maxAge: this.authService.getRefreshTtlMs(),
    };
  }

  private setRefreshCookie(res: Response, refreshToken: string): void {
    res.cookie(
      REFRESH_COOKIE_NAME,
      refreshToken,
      this.getRefreshCookieOptions(),
    );
  }

  private clearRefreshCookie(res: Response): void {
    const { maxAge: _maxAge, ...clearOptions } = this.getRefreshCookieOptions();
    void _maxAge;
    res.clearCookie(REFRESH_COOKIE_NAME, clearOptions);
  }

  private getRefreshCookie(req: Request): string | undefined {
    const cookies = req.cookies as Record<string, unknown> | undefined;
    const raw = cookies?.[REFRESH_COOKIE_NAME];
    return typeof raw === 'string' && raw.length > 0 ? raw : undefined;
  }

  private assertTrustedOrigin(req: Request): void {
    const origin = req.headers.origin;
    if (!origin) {
      return;
    }

    const allowedOrigins =
      this.configService.get<string[]>('cors.origins') ?? [];
    if (!allowedOrigins.includes(origin)) {
      throw new ForbiddenException('Untrusted request origin for cookie auth');
    }
  }
}
