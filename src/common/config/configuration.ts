import { Logger } from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

export const GOOGLE_OAUTH_SCOPES = [
  'openid',
  'email',
  'profile',
  'https://www.googleapis.com/auth/drive.file',
] as const;

export interface AppConfig {
  port: number;
  nodeEnv: string;
  jwt: {
    accessSecret: string;
    refreshSecret: string;
    accessExpiresIn: string;
    refreshExpiresIn: string;
  };
  google: {
    oauthClientId: string;
    driveRootFolderName: string;
    scopes: readonly string[];
  };
  cors: {
    origins: string[];
  };
}

let ephemeralAccessSecret: string | null = null;
let ephemeralRefreshSecret: string | null = null;

function readFallbackOAuthClientId(): string {
  try {
    const configPath = join(process.cwd(), 'firebase-applet-config.json');
    if (!existsSync(configPath)) {
      return '';
    }
    const parsed = JSON.parse(readFileSync(configPath, 'utf8')) as {
      oAuthClientId?: unknown;
    };
    return typeof parsed.oAuthClientId === 'string'
      ? parsed.oAuthClientId.trim()
      : '';
  } catch {
    return '';
  }
}

const configLogger = new Logger('AppConfig');

function resolveJwtSecret(
  envValue: string | undefined,
  envName: string,
  cache: 'access' | 'refresh',
): string {
  const trimmed = envValue?.trim();
  if (trimmed) {
    return trimmed;
  }

  if (cache === 'access') {
    if (!ephemeralAccessSecret) {
      ephemeralAccessSecret = randomBytes(32).toString('hex');
      configLogger.warn(
        `${envName} is not set; using an ephemeral in-memory secret. Configure ${envName} in environment secrets for persistent sessions across restarts.`,
      );
    }
    return ephemeralAccessSecret;
  }

  if (!ephemeralRefreshSecret) {
    ephemeralRefreshSecret = randomBytes(32).toString('hex');
    configLogger.warn(
      `${envName} is not set; using an ephemeral in-memory secret. Configure ${envName} in environment secrets for persistent sessions across restarts.`,
    );
  }
  return ephemeralRefreshSecret;
}

export default (): AppConfig => {
  const nodeEnv = process.env.NODE_ENV?.trim() || 'development';
  const rawOrigins = process.env.FRONTEND_ORIGINS?.trim();
  const origins = rawOrigins
    ? rawOrigins
        .split(',')
        .map((origin) => origin.trim())
        .filter((origin) => origin.length > 0 && origin !== '*')
    : ['http://localhost:5173', 'http://localhost:3000'];

  const oauthClientId =
    process.env.GOOGLE_OAUTH_CLIENT_ID?.trim() || readFallbackOAuthClientId();

  return {
    port: Number.parseInt(process.env.PORT ?? '3000', 10) || 3000,
    nodeEnv,
    jwt: {
      accessSecret: resolveJwtSecret(
        process.env.JWT_ACCESS_SECRET,
        'JWT_ACCESS_SECRET',
        'access',
      ),
      refreshSecret: resolveJwtSecret(
        process.env.JWT_REFRESH_SECRET,
        'JWT_REFRESH_SECRET',
        'refresh',
      ),
      accessExpiresIn: process.env.JWT_ACCESS_EXPIRES_IN?.trim() || '15m',
      refreshExpiresIn: process.env.JWT_REFRESH_EXPIRES_IN?.trim() || '30d',
    },
    google: {
      oauthClientId,
      driveRootFolderName:
        process.env.GOOGLE_DRIVE_ROOT_FOLDER_NAME?.trim() || 'NC41 Lab',
      scopes: GOOGLE_OAUTH_SCOPES,
    },
    cors: {
      origins,
    },
  };
};
