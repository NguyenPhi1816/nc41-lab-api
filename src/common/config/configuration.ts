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
    oauthClientSecret: string;
    tokenEncryptionKey: string;
    pickerAppId: string;
    driveRootFolderName: string;
    scopes: readonly string[];
  };
  cors: {
    origins: string[];
  };
  admin: {
    username: string;
    password: string;
    tokenExpiresIn: string;
  };
  vision: {
    modalBaseUrl: string;
    modalInternalSecret: string;
    timeoutMs: number;
    fluxFillBaseUrl: string;
    fluxFillTimeoutMs: number;
  };
}

let ephemeralAccessSecret: string | null = null;
let ephemeralRefreshSecret: string | null = null;

function readFirebaseAppletConfig(): {
  oAuthClientId: string;
  messagingSenderId: string;
} {
  try {
    const configPath = join(process.cwd(), 'firebase-applet-config.json');
    if (!existsSync(configPath)) {
      return { oAuthClientId: '', messagingSenderId: '' };
    }
    const parsed = JSON.parse(readFileSync(configPath, 'utf8')) as {
      oAuthClientId?: unknown;
      messagingSenderId?: unknown;
    };
    return {
      oAuthClientId:
        typeof parsed.oAuthClientId === 'string'
          ? parsed.oAuthClientId.trim()
          : '',
      messagingSenderId:
        typeof parsed.messagingSenderId === 'string'
          ? parsed.messagingSenderId.trim()
          : '',
    };
  } catch {
    return { oAuthClientId: '', messagingSenderId: '' };
  }
}

function extractNumericProjectNumber(oauthClientId: string): string {
  const match = /^(\d+)-/.exec(oauthClientId.trim());
  return match?.[1] ?? '';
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

  const firebaseConfig = readFirebaseAppletConfig();
  const oauthClientId =
    process.env.GOOGLE_OAUTH_CLIENT_ID?.trim() || firebaseConfig.oAuthClientId;
  const oauthClientSecret =
    process.env.GOOGLE_OAUTH_CLIENT_SECRET?.trim() || '';
  const pickerAppId =
    extractNumericProjectNumber(oauthClientId) ||
    firebaseConfig.messagingSenderId;
  const jwtRefreshSecret = resolveJwtSecret(
    process.env.JWT_REFRESH_SECRET,
    'JWT_REFRESH_SECRET',
    'refresh',
  );
  const tokenEncryptionKey =
    process.env.GOOGLE_TOKEN_ENCRYPTION_KEY?.trim() || jwtRefreshSecret;

  return {
    port: Number.parseInt(process.env.PORT ?? '3000', 10) || 3000,
    nodeEnv,
    jwt: {
      accessSecret: resolveJwtSecret(
        process.env.JWT_ACCESS_SECRET,
        'JWT_ACCESS_SECRET',
        'access',
      ),
      refreshSecret: jwtRefreshSecret,
      accessExpiresIn: process.env.JWT_ACCESS_EXPIRES_IN?.trim() || '15m',
      refreshExpiresIn: process.env.JWT_REFRESH_EXPIRES_IN?.trim() || '30d',
    },
    google: {
      oauthClientId,
      oauthClientSecret,
      tokenEncryptionKey,
      pickerAppId,
      driveRootFolderName:
        process.env.GOOGLE_DRIVE_ROOT_FOLDER_NAME?.trim() || 'NC41 Lab',
      scopes: GOOGLE_OAUTH_SCOPES,
    },
    cors: {
      origins,
    },
    admin: {
      username: process.env.ADMIN_USERNAME?.trim() || 'admin',
      password: process.env.ADMIN_PASSWORD?.trim() || '123123@',
      tokenExpiresIn: process.env.ADMIN_JWT_EXPIRES_IN?.trim() || '12h',
    },
    vision: {
      modalBaseUrl: (process.env.MODAL_VISION_BASE_URL?.trim() || '').replace(
        /\/+$/,
        '',
      ),
      modalInternalSecret: process.env.MODAL_INTERNAL_SECRET?.trim() || '',
      timeoutMs:
        Number.parseInt(process.env.MODAL_VISION_TIMEOUT_MS ?? '60000', 10) ||
        60000,
      fluxFillBaseUrl: (
        process.env.MODAL_FLUX_FILL_BASE_URL?.trim() || ''
      ).replace(/\/+$/, ''),
      fluxFillTimeoutMs:
        Number.parseInt(
          process.env.MODAL_FLUX_FILL_TIMEOUT_MS ?? '180000',
          10,
        ) || 180000,
    },
  };
};
