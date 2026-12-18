import {
  type CanActivate,
  type ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import type { Request } from 'express';

export interface AdminJwtPayload {
  sub: string;
  username: string;
  role: 'admin';
  type: 'admin_access';
}

@Injectable()
export class AdminAuthGuard implements CanActivate {
  constructor(
    private readonly jwtService: JwtService,
    private readonly configService: ConfigService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context
      .switchToHttp()
      .getRequest<Request & { admin?: AdminJwtPayload }>();

    const authHeader = request.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      throw new UnauthorizedException('Admin authentication required');
    }

    const token = authHeader.slice('Bearer '.length).trim();
    if (!token) {
      throw new UnauthorizedException('Admin authentication required');
    }

    const secret = this.configService.get<string>('jwt.accessSecret');
    if (!secret) {
      throw new UnauthorizedException('JWT access secret is not configured');
    }

    try {
      const payload = await this.jwtService.verifyAsync<AdminJwtPayload>(
        token,
        { secret },
      );
      if (
        !payload ||
        payload.type !== 'admin_access' ||
        payload.role !== 'admin' ||
        !payload.username
      ) {
        throw new UnauthorizedException('Invalid admin access token');
      }
      request.admin = payload;
      return true;
    } catch {
      throw new UnauthorizedException('Invalid or expired admin access token');
    }
  }
}
