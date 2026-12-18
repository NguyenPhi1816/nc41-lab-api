import { Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { createHash, timingSafeEqual } from 'node:crypto';
import { parseDurationToMs } from '../common/utils/duration.util';
import type { AdminJwtPayload } from './guards/admin-auth.guard';

const DEFAULT_ADMIN_TTL_MS = 12 * 60 * 60 * 1000;

export interface AdminLoginResponse {
  accessToken: string;
  expiresInSeconds: number;
  admin: {
    username: string;
    role: 'admin';
  };
}

@Injectable()
export class AdminService {
  constructor(
    private readonly jwtService: JwtService,
    private readonly configService: ConfigService,
  ) {}

  async login(username: string, password: string): Promise<AdminLoginResponse> {
    const expectedUsername =
      this.configService.get<string>('admin.username') ?? 'admin';
    const expectedPassword =
      this.configService.get<string>('admin.password') ?? '123123@';

    const usernameMatches = this.constantTimeEquals(username, expectedUsername);
    const passwordMatches = this.constantTimeEquals(password, expectedPassword);

    if (!usernameMatches || !passwordMatches) {
      throw new UnauthorizedException('Invalid admin username or password');
    }

    const secret = this.configService.getOrThrow<string>('jwt.accessSecret');
    const expiresInRaw =
      this.configService.get<string>('admin.tokenExpiresIn') ?? '12h';
    const ttlSeconds = Math.floor(
      parseDurationToMs(expiresInRaw, DEFAULT_ADMIN_TTL_MS) / 1_000,
    );

    const payload: AdminJwtPayload = {
      sub: 'admin',
      username: expectedUsername,
      role: 'admin',
      type: 'admin_access',
    };

    const accessToken = await this.jwtService.signAsync(payload, {
      secret,
      expiresIn: ttlSeconds,
    });

    return {
      accessToken,
      expiresInSeconds: ttlSeconds,
      admin: {
        username: expectedUsername,
        role: 'admin',
      },
    };
  }

  private constantTimeEquals(a: string, b: string): boolean {
    const digestA = createHash('sha256').update(a, 'utf8').digest();
    const digestB = createHash('sha256').update(b, 'utf8').digest();
    return timingSafeEqual(digestA, digestB);
  }
}
