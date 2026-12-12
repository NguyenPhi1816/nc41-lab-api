import {
  BadRequestException,
  ConflictException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import type { User } from '@prisma/client';
import * as bcrypt from 'bcryptjs';
import { createHash, randomUUID, timingSafeEqual } from 'node:crypto';
import type {
  JwtAccessPayload,
  JwtRefreshPayload,
} from '../common/interfaces/authenticated-user.interface';
import { parseDurationToMs } from '../common/utils/duration.util';
import { assertSafeHttpsUrl } from '../common/utils/url-validation.util';
import { PrismaService } from '../prisma/prisma.service';
import { UserResponseDto } from '../users/dto/user-response.dto';
import { UsersService } from '../users/users.service';
import type { LoginDto } from './dto/login.dto';
import type { RegisterDto } from './dto/register.dto';
import type { UpdateProfileDto } from './dto/update-profile.dto';

export interface AuthTokensResponse {
  user: UserResponseDto;
  accessToken: string;
  refreshToken: string;
}

const BCRYPT_ROUNDS = 12;
const DEFAULT_ACCESS_TTL_MS = 15 * 60 * 1000;
const DEFAULT_REFRESH_TTL_MS = 30 * 24 * 60 * 60 * 1000;

// Precomputed bcrypt hash used to normalize timing when email is not found.
const DUMMY_PASSWORD_HASH =
  '$2a$12$C6UzMDM.H6dfI/f/IKcEeO9aM8K1z4kS4iB8uF1rJ5cN2vP7xW9yG';

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly usersService: UsersService,
    private readonly jwtService: JwtService,
    private readonly configService: ConfigService,
  ) {}

  async register(
    dto: RegisterDto,
    userAgent?: string,
  ): Promise<AuthTokensResponse> {
    const existing = await this.usersService.findByEmail(dto.email);
    if (existing) {
      throw new ConflictException('Email is already registered');
    }

    const passwordHash = await bcrypt.hash(dto.password, BCRYPT_ROUNDS);
    const user = await this.usersService.create({
      email: dto.email,
      passwordHash,
      displayName: dto.displayName,
    });

    return this.issueTokenPair(user, userAgent);
  }

  async login(dto: LoginDto, userAgent?: string): Promise<AuthTokensResponse> {
    const user = await this.usersService.findByEmail(dto.email);
    if (!user) {
      await bcrypt.compare(dto.password, DUMMY_PASSWORD_HASH);
      throw new UnauthorizedException('Invalid email or password');
    }

    const passwordMatches = await bcrypt.compare(
      dto.password,
      user.passwordHash,
    );
    if (!passwordMatches) {
      throw new UnauthorizedException('Invalid email or password');
    }

    return this.issueTokenPair(user, userAgent);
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
      // Reuse detection: revoke all active sessions for this user.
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
      passwordHash?: string;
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

    let passwordChanged = false;
    if (dto.newPassword !== undefined) {
      if (!dto.currentPassword) {
        throw new BadRequestException(
          'currentPassword is required when changing password',
        );
      }

      const validCurrent = await bcrypt.compare(
        dto.currentPassword,
        user.passwordHash,
      );
      if (!validCurrent) {
        throw new UnauthorizedException('Current password is incorrect');
      }

      updateData.passwordHash = await bcrypt.hash(
        dto.newPassword,
        BCRYPT_ROUNDS,
      );
      passwordChanged = true;
    } else if (dto.currentPassword !== undefined) {
      throw new BadRequestException(
        'newPassword is required when currentPassword is provided',
      );
    }

    if (Object.keys(updateData).length === 0) {
      return this.usersService.toResponseDto(user);
    }

    const updatedUser = await this.prisma.$transaction(async (tx) => {
      const saved = await tx.user.update({
        where: { id: userId },
        data: updateData,
      });

      if (passwordChanged) {
        await tx.refreshToken.updateMany({
          where: { userId, revokedAt: null },
          data: { revokedAt: new Date() },
        });
      }

      return saved;
    });

    return this.usersService.toResponseDto(updatedUser);
  }

  getRefreshTtlMs(): number {
    const raw =
      this.configService.get<string>('jwt.refreshExpiresIn') ?? '30d';
    return parseDurationToMs(raw, DEFAULT_REFRESH_TTL_MS);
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
