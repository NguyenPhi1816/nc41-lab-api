import { randomBytes } from 'node:crypto';

export interface AppConfig {
  port: number;
  nodeEnv: string;
  jwt: {
    accessSecret: string;
    refreshSecret: string;
    accessExpiresIn: string;
    refreshExpiresIn: string;
  };
  cloudinary: {
    cloudName: string;
    apiKey: string;
    apiSecret: string;
  };
  cors: {
    origins: string[];
  };
}

let ephemeralAccessSecret: string | null = null;
let ephemeralRefreshSecret: string | null = null;

function resolveJwtSecret(
  envValue: string | undefined,
  envName: string,
  nodeEnv: string,
  cache: 'access' | 'refresh',
): string {
  const trimmed = envValue?.trim();
  if (trimmed) {
    return trimmed;
  }

  if (nodeEnv === 'production') {
    throw new Error(`Missing required environment variable: ${envName}`);
  }

  if (cache === 'access') {
    ephemeralAccessSecret ??= randomBytes(32).toString('hex');
    return ephemeralAccessSecret;
  }
  ephemeralRefreshSecret ??= randomBytes(32).toString('hex');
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

  return {
    port: Number.parseInt(process.env.PORT ?? '3000', 10) || 3000,
    nodeEnv,
    jwt: {
      accessSecret: resolveJwtSecret(
        process.env.JWT_ACCESS_SECRET,
        'JWT_ACCESS_SECRET',
        nodeEnv,
        'access',
      ),
      refreshSecret: resolveJwtSecret(
        process.env.JWT_REFRESH_SECRET,
        'JWT_REFRESH_SECRET',
        nodeEnv,
        'refresh',
      ),
      accessExpiresIn: process.env.JWT_ACCESS_EXPIRES_IN?.trim() || '15m',
      refreshExpiresIn: process.env.JWT_REFRESH_EXPIRES_IN?.trim() || '30d',
    },
    cloudinary: {
      cloudName: process.env.CLOUDINARY_CLOUD_NAME?.trim() || '',
      apiKey: process.env.CLOUDINARY_API_KEY?.trim() || '',
      apiSecret: process.env.CLOUDINARY_API_SECRET?.trim() || '',
    },
    cors: {
      origins,
    },
  };
};
