import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import type { User } from '@prisma/client';
import { createHash, randomUUID, timingSafeEqual } from 'node:crypto';
import type {
  JwtAccessPayload,
  JwtRefreshPayload,
} from '../common/interfaces/authenticated-user.interface';
import { parseDurationToMs } from '../common/utils/duration.util';
import { assertSafeHttpsUrl } from '../common/utils/url-validation.util';
import {
  type FreshDriveAccessTokenResponse,
  GoogleDriveTokenService,
} from '../media/google-drive-token.service';
import { MediaService } from '../media/media.service';
import { PrismaService } from '../prisma/prisma.service';
import { UserResponseDto } from '../users/dto/user-response.dto';
import { UsersService } from '../users/users.service';
import type { GoogleAuthDto } from './dto/google-auth.dto';
import type { UpdateProfileDto } from './dto/update-profile.dto';

export interface AuthTokensResponse {
  user: UserResponseDto;
  accessToken: string;
  refreshToken: string;
}

export interface GoogleClientConfigResponse {
  clientId: string;
  pickerAppId: string;
  scopes: readonly string[];
  driveRootFolderName: string;
  supportsOfflineDrive: boolean;
}

interface GoogleTokenInfoResponse {
  aud?: string;
  azp?: string;
  scope?: string;
  exp?: string;
  expires_in?: string;
  email?: string;
  email_verified?: string | boolean;
  sub?: string;
}

interface GoogleUserInfoResponse {
  sub?: string;
  email?: string;
  email_verified?: boolean;
  name?: string;
  picture?: string;
}

const DEFAULT_ACCESS_TTL_MS = 15 * 60 * 1000;
const DEFAULT_REFRESH_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const REQUIRED_DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive.file';
const GOOGLE_TOKENINFO_URL = 'https://www.googleapis.com/oauth2/v3/tokeninfo';
const GOOGLE_USERINFO_URL = 'https://www.googleapis.com/oauth2/v3/userinfo';

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly usersService: UsersService,
    private readonly mediaService: MediaService,
    private readonly googleDriveTokenService: GoogleDriveTokenService,
    private readonly jwtService: JwtService,
    private readonly configService: ConfigService,
  ) {}

  getGoogleClientConfig(): GoogleClientConfigResponse {
    return {
      clientId: this.configService.get<string>('google.oauthClientId') ?? '',
      pickerAppId: this.configService.get<string>('google.pickerAppId') ?? '',
      scopes: this.configService.get<readonly string[]>('google.scopes') ?? [
        'openid',
        'email',
        'profile',
        REQUIRED_DRIVE_SCOPE,
      ],
      driveRootFolderName:
        this.configService.get<string>('google.driveRootFolderName') ??
        'NC41 Lab',
      supportsOfflineDrive:
        this.googleDriveTokenService.isOfflineDriveConfigured(),
    };
  }

  async signInWithGoogle(
    dto: GoogleAuthDto,
    userAgent?: string,
  ): Promise<AuthTokensResponse> {
    let accessToken: string;
    let refreshToken: string | undefined;
    let expiresInSeconds = 3000;

    if (dto.authorizationCode?.trim()) {
      const exchanged =
        await this.googleDriveTokenService.exchangeAuthorizationCode(
          dto.authorizationCode.trim(),
        );
      accessToken = exchanged.accessToken;
      refreshToken = exchanged.refreshToken;
      expiresInSeconds = exchanged.expiresInSeconds;
    } else if (dto.googleAccessToken?.trim()) {
      accessToken = dto.googleAccessToken.trim();
    } else {
      throw new BadRequestException(
        'Either authorizationCode or googleAccessToken is required to sign in with Google',
      );
    }

    const verifiedIdentity = await this.verifyGoogleAccessToken(accessToken);

    let user = await this.usersService.upsertFromGoogle({
      googleId: verifiedIdentity.googleId,
      email: verifiedIdentity.email,
      displayName: verifiedIdentity.displayName,
      avatarUrl: verifiedIdentity.avatarUrl,
    });

    if (refreshToken) {
      await this.googleDriveTokenService.storeEncryptedRefreshToken(
        user.id,
        refreshToken,
      );
    }
    this.googleDriveTokenService.cacheAccessToken(
      user.id,
      accessToken,
      expiresInSeconds,
    );

    // Link / initialize NC41 Lab Drive folders using the verified Google access token.
    await this.mediaService.ensureUserFolders(user.id, accessToken);
    user = await this.usersService.findByIdOrThrow(user.id);

    return this.issueTokenPair(user, userAgent);
  }

  async getDriveAccessToken(
    userId: string,
  ): Promise<FreshDriveAccessTokenResponse> {
    return this.googleDriveTokenService.getFreshDriveAccessToken(userId);
  }

  async disconnectDrive(userId: string): Promise<{ disconnected: true }> {
    return this.googleDriveTokenService.disconnectDrive(userId);
  }

  async refresh(
    rawRefreshToken: string,
    userAgent?: string,
  ): Promise<AuthTokensResponse> {
    if (!rawRefreshToken) {
      throw new UnauthorizedException('Refresh token is required');
    }

    const payload = await this.verifyRefreshToken(rawRefreshToken);
    const storedToken = await this.prisma.refreshToken.findUnique({
      where: { id: payload.jti },
      include: { user: true },
    });

    if (!storedToken || storedToken.userId !== payload.sub) {
      throw new UnauthorizedException('Invalid refresh token');
    }

    if (storedToken.revokedAt !== null) {
      await this.prisma.refreshToken.updateMany({
        where: { userId: storedToken.userId, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      throw new UnauthorizedException('Refresh token has already been revoked');
    }

    if (storedToken.expiresAt.getTime() <= Date.now()) {
      await this.prisma.refreshToken.update({
        where: { id: storedToken.id },
        data: { revokedAt: new Date() },
      });
      throw new UnauthorizedException('Refresh token has expired');
    }

    const incomingHash = this.hashToken(rawRefreshToken);
    if (!this.constantTimeEquals(incomingHash, storedToken.tokenHash)) {
      throw new UnauthorizedException('Invalid refresh token');
    }

    return this.rotateRefreshToken(storedToken.id, storedToken.user, userAgent);
  }

  async logout(rawRefreshToken?: string): Promise<{ success: true }> {
    if (!rawRefreshToken) {
      return { success: true };
    }

    try {
      const payload = await this.verifyRefreshToken(rawRefreshToken);
      const tokenHash = this.hashToken(rawRefreshToken);

      await this.prisma.refreshToken.updateMany({
        where: {
          id: payload.jti,
          userId: payload.sub,
          tokenHash,
          revokedAt: null,
        },
        data: { revokedAt: new Date() },
      });
    } catch {
      // Treat expired or already-invalid tokens as safely logged out.
    }

    return { success: true };
  }

  async getMe(userId: string): Promise<UserResponseDto> {
    const user = await this.usersService.findByIdOrThrow(userId);
    return this.usersService.toResponseDto(user);
  }

  async updateMe(
    userId: string,
    dto: UpdateProfileDto,
  ): Promise<UserResponseDto> {
    const user = await this.usersService.findByIdOrThrow(userId);
    const updateData: {
      displayName?: string;
      avatarUrl?: string | null;
    } = {};

    if (dto.displayName !== undefined) {
      updateData.displayName = dto.displayName;
    }

    if (dto.avatarUrl !== undefined) {
      if (dto.avatarUrl !== null) {
        assertSafeHttpsUrl(dto.avatarUrl, 'avatarUrl');
      }
      updateData.avatarUrl = dto.avatarUrl;
    }

    if (Object.keys(updateData).length === 0) {
      return this.usersService.toResponseDto(user);
    }

    const updatedUser = await this.usersService.update(userId, updateData);
    return this.usersService.toResponseDto(updatedUser);
  }

  getRefreshTtlMs(): number {
    const raw =
      this.configService.get<string>('jwt.refreshExpiresIn') ?? '30d';
    return parseDurationToMs(raw, DEFAULT_REFRESH_TTL_MS);
  }

  private async verifyGoogleAccessToken(googleAccessToken: string): Promise<{
    googleId: string;
    email: string;
    displayName: string;
    avatarUrl: string | null;
  }> {
    const tokenInfoRes = await fetch(
      `${GOOGLE_TOKENINFO_URL}?access_token=${encodeURIComponent(googleAccessToken)}`,
    );
    if (!tokenInfoRes.ok) {
      throw new UnauthorizedException('Invalid or expired Google access token');
    }

    const tokenInfo = (await tokenInfoRes.json()) as GoogleTokenInfoResponse;

    const expectedClientId = this.configService.get<string>(
      'google.oauthClientId',
    );
    if (expectedClientId) {
      const tokenClientId = tokenInfo.aud || tokenInfo.azp;
      if (tokenClientId && tokenClientId !== expectedClientId) {
        this.logger.warn(
          `Rejected Google access token issued for unexpected client ID`,
        );
        throw new UnauthorizedException(
          'Google access token was not issued for this application',
        );
      }
    }

    const grantedScopes = (tokenInfo.scope ?? '')
      .split(/\s+/)
      .filter((s) => s.length > 0);
    if (!grantedScopes.includes(REQUIRED_DRIVE_SCOPE)) {
      throw new ForbiddenException(
        'Google Drive access (drive.file) must be granted to sign in to NC41 Lab',
      );
    }

    const userInfoRes = await fetch(GOOGLE_USERINFO_URL, {
      headers: {
        Authorization: `Bearer ${googleAccessToken}`,
      },
    });
    if (!userInfoRes.ok) {
      throw new UnauthorizedException(
        'Unable to verify Google user profile from access token',
      );
    }

    const userInfo = (await userInfoRes.json()) as GoogleUserInfoResponse;
    if (!userInfo.sub || !userInfo.email) {
      throw new UnauthorizedException(
        'Google account did not return required identity fields',
      );
    }
    if (userInfo.email_verified !== true) {
      throw new ForbiddenException('Google account email must be verified');
    }

    return {
      googleId: userInfo.sub,
      email: userInfo.email.trim().toLowerCase(),
      displayName:
        userInfo.name?.trim() || userInfo.email.split('@')[0] || 'NC41 User',
      avatarUrl: userInfo.picture?.trim() || null,
    };
  }

  private async issueTokenPair(
    user: User,
    userAgent?: string,
  ): Promise<AuthTokensResponse> {
    const { accessToken, refreshToken, tokenId, tokenHash, expiresAt } =
      await this.signTokens(user);

    await this.prisma.refreshToken.create({
      data: {
        id: tokenId,
        userId: user.id,
        tokenHash,
        expiresAt,
        userAgent: userAgent?.slice(0, 512) ?? null,
      },
    });

    return {
      user: this.usersService.toResponseDto(user),
      accessToken,
      refreshToken,
    };
  }

  private async rotateRefreshToken(
    previousTokenId: string,
    user: User,
    userAgent?: string,
  ): Promise<AuthTokensResponse> {
    const { accessToken, refreshToken, tokenId, tokenHash, expiresAt } =
      await this.signTokens(user);

    await this.prisma.$transaction(async (tx) => {
      const revoked = await tx.refreshToken.updateMany({
        where: { id: previousTokenId, revokedAt: null },
        data: { revokedAt: new Date() },
      });

      if (revoked.count === 0) {
        throw new UnauthorizedException('Refresh token has already been used');
      }

      await tx.refreshToken.create({
        data: {
          id: tokenId,
          userId: user.id,
          tokenHash,
          expiresAt,
          userAgent: userAgent?.slice(0, 512) ?? null,
        },
      });
    });

    return {
      user: this.usersService.toResponseDto(user),
      accessToken,
      refreshToken,
    };
  }

  private async signTokens(user: User): Promise<{
    accessToken: string;
    refreshToken: string;
    tokenId: string;
    tokenHash: string;
    expiresAt: Date;
  }> {
    const accessSecret = this.configService.getOrThrow<string>(
      'jwt.accessSecret',
    );
    const refreshSecret = this.configService.getOrThrow<string>(
      'jwt.refreshSecret',
    );
    const accessExpiresIn =
      this.configService.get<string>('jwt.accessExpiresIn') ?? '15m';
    const refreshExpiresIn =
      this.configService.get<string>('jwt.refreshExpiresIn') ?? '30d';

    const accessTtlSeconds = Math.floor(
      parseDurationToMs(accessExpiresIn, DEFAULT_ACCESS_TTL_MS) / 1_000,
    );
    const refreshTtlMs = parseDurationToMs(
      refreshExpiresIn,
      DEFAULT_REFRESH_TTL_MS,
    );
    const refreshTtlSeconds = Math.floor(refreshTtlMs / 1_000);

    const tokenId = randomUUID();
    const accessPayload: JwtAccessPayload = {
      sub: user.id,
      email: user.email,
      type: 'access',
    };
    const refreshPayload: JwtRefreshPayload = {
      sub: user.id,
      email: user.email,
      jti: tokenId,
      type: 'refresh',
    };

    const [accessToken, refreshToken] = await Promise.all([
      this.jwtService.signAsync(accessPayload, {
        secret: accessSecret,
        expiresIn: accessTtlSeconds,
      }),
      this.jwtService.signAsync(refreshPayload, {
        secret: refreshSecret,
        expiresIn: refreshTtlSeconds,
      }),
    ]);

    return {
      accessToken,
      refreshToken,
      tokenId,
      tokenHash: this.hashToken(refreshToken),
      expiresAt: new Date(Date.now() + refreshTtlMs),
    };
  }

  private async verifyRefreshToken(token: string): Promise<JwtRefreshPayload> {
    const refreshSecret = this.configService.getOrThrow<string>(
      'jwt.refreshSecret',
    );

    try {
      const payload = await this.jwtService.verifyAsync<JwtRefreshPayload>(
        token,
        {
          secret: refreshSecret,
        },
      );
      if (!payload?.sub || !payload?.jti || payload.type !== 'refresh') {
        throw new UnauthorizedException('Invalid refresh token');
      }
      return payload;
    } catch {
      throw new UnauthorizedException('Invalid or expired refresh token');
    }
  }

  private hashToken(token: string): string {
    return createHash('sha256').update(token).digest('hex');
  }

  private constantTimeEquals(a: string, b: string): boolean {
    const bufA = Buffer.from(a, 'utf8');
    const bufB = Buffer.from(b, 'utf8');
    if (bufA.length !== bufB.length) {
      return false;
    }
    return timingSafeEqual(bufA, bufB);
  }
}
