import {
  createParamDecorator,
  ExecutionContext,
  UnauthorizedException,
} from '@nestjs/common';
import type { Request } from 'express';

export const GOOGLE_ACCESS_TOKEN_HEADER = 'x-google-access-token';

function extractHeaderToken(req: Request): string | undefined {
  const raw = req.headers[GOOGLE_ACCESS_TOKEN_HEADER];
  const value = Array.isArray(raw) ? raw[0] : raw;
  const trimmed = value?.trim();
  if (!trimmed) {
    return undefined;
  }
  return trimmed.startsWith('Bearer ') ? trimmed.slice(7).trim() : trimmed;
}

export const GoogleAccessToken = createParamDecorator(
  (
    required: boolean | undefined,
    ctx: ExecutionContext,
  ): string | undefined => {
    const req = ctx.switchToHttp().getRequest<Request>();
    const token = extractHeaderToken(req);
    const isRequired = required !== false;

    if (isRequired && !token) {
      throw new UnauthorizedException(
        'Missing X-Google-Access-Token header for Google Drive access',
      );
    }

    return token;
  },
);
