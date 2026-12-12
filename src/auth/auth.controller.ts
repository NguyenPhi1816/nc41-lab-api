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
  ApiCreatedResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import type { CookieOptions, Request, Response } from 'express';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import type { AuthenticatedUser } from '../common/interfaces/authenticated-user.interface';
import { UserResponseDto } from '../users/dto/user-response.dto';
import { AuthService, type AuthTokensResponse } from './auth.service';
import { LoginDto } from './dto/login.dto';
import { LogoutDto } from './dto/logout.dto';
import { RefreshTokenDto } from './dto/refresh-token.dto';
import { RegisterDto } from './dto/register.dto';
import { UpdateProfileDto } from './dto/update-profile.dto';

const REFRESH_COOKIE_NAME = 'nc41_refresh_token';

@ApiTags('Auth')
@Controller('auth')
export class AuthController {
  constructor(
    private readonly authService: AuthService,
    private readonly configService: ConfigService,
  ) {}

  @Post('register')
  @ApiOperation({ summary: 'Register a new NC41 Lab account' })
  @ApiCreatedResponse({ description: 'Account created and tokens issued' })
  async register(
    @Body() dto: RegisterDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<AuthTokensResponse> {
    const result = await this.authService.register(
      dto,
      req.headers['user-agent'],
    );
    if (dto.useCookie) {
      this.setRefreshCookie(res, result.refreshToken);
    }
    return result;
  }

  @Post('login')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Log in with email and password' })
  @ApiOkResponse({ description: 'Authenticated and tokens issued' })
  async login(
    @Body() dto: LoginDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<AuthTokensResponse> {
    const result = await this.authService.login(dto, req.headers['user-agent']);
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

  @Get('me')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth('access-token')
  @ApiOperation({
    summary: 'Get authenticated user profile and storage usage',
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
  @ApiOperation({ summary: 'Update displayName, avatarUrl, or password' })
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
