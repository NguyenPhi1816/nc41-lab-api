import {
  BadGatewayException,
  Injectable,
  Logger,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  createCipheriv,
  createDecipheriv,
  hkdfSync,
  randomBytes,
} from 'node:crypto';
import { UsersService } from '../users/users.service';

const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token';
const GOOGLE_REVOKE_URL = 'https://oauth2.googleapis.com/revoke';
const ENCRYPTION_VERSION = 'v1';
const HKDF_SALT = 'nc41-lab-google-token-salt-v1';
const HKDF_INFO = 'google-refresh-token-aes-256-gcm';
const IV_LENGTH_BYTES = 12;
const AUTH_TAG_LENGTH_BYTES = 16;
const ACCESS_TOKEN_BUFFER_MS = 2 * 60 * 1000;
const MAX_CACHED_USERS = 2000;

interface GoogleTokenEndpointResponse {
  access_token?: string;
  expires_in?: number;
  refresh_token?: string;
  scope?: string;
  token_type?: string;
  error?: string;
  error_description?: string;
}

interface CachedDriveToken {
  accessToken: string;
  expiresAtMs: number;
}

export interface ExchangedGoogleCodeResult {
  accessToken: string;
  refreshToken?: string;
  expiresInSeconds: number;
  scope?: string;
}

export interface FreshDriveAccessTokenResponse {
  accessToken: string;
  expiresAt: string;
  expiresInSeconds: number;
}

@Injectable()
export class GoogleDriveTokenService {
  private readonly logger = new Logger(GoogleDriveTokenService.name);
  private readonly accessTokenCache = new Map<string, CachedDriveToken>();
  private readonly inFlightRefreshes = new Map<
    string,
    Promise<FreshDriveAccessTokenResponse>
  >();

  constructor(
    private readonly configService: ConfigService,
    private readonly usersService: UsersService,
  ) {}

  isOfflineDriveConfigured(): boolean {
    const clientId =
      this.configService.get<string>('google.oauthClientId') ?? '';
    const clientSecret =
      this.configService.get<string>('google.oauthClientSecret') ?? '';
    return clientId.length > 0 && clientSecret.length > 0;
  }

  encryptRefreshToken(plaintext: string): string {
    const key = this.deriveEncryptionKey();
    const iv = randomBytes(IV_LENGTH_BYTES);
    const cipher = createCipheriv('aes-256-gcm', key, iv);
    const encrypted = Buffer.concat([
      cipher.update(plaintext, 'utf8'),
      cipher.final(),
    ]);
    const authTag = cipher.getAuthTag();
    return [
      ENCRYPTION_VERSION,
      iv.toString('base64url'),
      authTag.toString('base64url'),
      encrypted.toString('base64url'),
    ].join(':');
  }

  decryptRefreshToken(payload: string): string {
    const parts = payload.split(':');
    if (parts.length !== 4 || parts[0] !== ENCRYPTION_VERSION) {
      throw new Error('Invalid encrypted token envelope');
    }

    const iv = Buffer.from(parts[1], 'base64url');
    const authTag = Buffer.from(parts[2], 'base64url');
    const ciphertext = Buffer.from(parts[3], 'base64url');

    if (
      iv.length !== IV_LENGTH_BYTES ||
      authTag.length !== AUTH_TAG_LENGTH_BYTES ||
      ciphertext.length === 0
    ) {
      throw new Error('Malformed encrypted token payload');
    }

    const key = this.deriveEncryptionKey();
    const decipher = createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(authTag);
    const decrypted = Buffer.concat([
      decipher.update(ciphertext),
      decipher.final(),
    ]);
    return decrypted.toString('utf8');
  }

  async exchangeAuthorizationCode(
    authorizationCode: string,
  ): Promise<ExchangedGoogleCodeResult> {
    const { clientId, clientSecret } = this.requireOAuthCredentials();

    const body = new URLSearchParams({
      code: authorizationCode,
      client_id: clientId,
      client_secret: clientSecret,
      redirect_uri: 'postmessage',
      grant_type: 'authorization_code',
    });

    const res = await fetch(GOOGLE_TOKEN_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: body.toString(),
    });

    const data = (await res
      .json()
      .catch(() => ({}))) as GoogleTokenEndpointResponse;
    if (!res.ok || !data.access_token) {
      this.logger.warn(
        `Google authorization code exchange failed (${res.status}): ${data.error ?? 'unknown'}`,
      );
      if (data.error === 'invalid_grant' || res.status === 400) {
        throw new UnauthorizedException(
          'Google authorization code is invalid or expired. Please sign in with Google again.',
        );
      }
      throw new BadGatewayException(
        'Unable to exchange Google authorization code',
      );
    }

    const expiresInSeconds =
      typeof data.expires_in === 'number' && data.expires_in > 0
        ? data.expires_in
        : 3600;

    return {
      accessToken: data.access_token,
      refreshToken: data.refresh_token?.trim() || undefined,
      expiresInSeconds,
      scope: data.scope,
    };
  }

  async storeEncryptedRefreshToken(
    userId: string,
    refreshToken: string,
  ): Promise<void> {
    const encrypted = this.encryptRefreshToken(refreshToken);
    await this.usersService.update(userId, {
      googleRefreshTokenEncrypted: encrypted,
      googleRefreshTokenUpdatedAt: new Date(),
    });
  }

  cacheAccessToken(
    userId: string,
    accessToken: string,
    expiresInSeconds: number,
  ): void {
    const safeTtlSeconds = Math.max(60, expiresInSeconds);
    const expiresAtMs = Date.now() + safeTtlSeconds * 1000;

    if (
      !this.accessTokenCache.has(userId) &&
      this.accessTokenCache.size >= MAX_CACHED_USERS
    ) {
      const oldestKey = this.accessTokenCache.keys().next().value;
      if (typeof oldestKey === 'string') {
        this.accessTokenCache.delete(oldestKey);
      }
    }

    this.accessTokenCache.set(userId, { accessToken, expiresAtMs });
  }

  evictCachedAccessToken(userId: string): void {
    this.accessTokenCache.delete(userId);
  }

  async resolveAccessToken(
    userId: string,
    explicitHeaderToken?: string,
  ): Promise<string> {
    const trimmed = explicitHeaderToken?.trim();
    if (trimmed) {
      return trimmed;
    }

    const fresh = await this.getFreshDriveAccessToken(userId);
    return fresh.accessToken;
  }

  async resolveOptionalAccessToken(
    userId: string,
    explicitHeaderToken?: string,
  ): Promise<string | undefined> {
    const trimmed = explicitHeaderToken?.trim();
    if (trimmed) {
      return trimmed;
    }

    const cached = this.getValidCachedToken(userId);
    if (cached) {
      return cached.accessToken;
    }

    if (!this.isOfflineDriveConfigured()) {
      return undefined;
    }

    const user = await this.usersService.findById(userId);
    if (!user?.googleRefreshTokenEncrypted) {
      return undefined;
    }

    const fresh = await this.getFreshDriveAccessToken(userId);
    return fresh.accessToken;
  }

  async getFreshDriveAccessToken(
    userId: string,
  ): Promise<FreshDriveAccessTokenResponse> {
    const cached = this.getValidCachedToken(userId);
    if (cached) {
      const remainingSeconds = Math.max(
        1,
        Math.floor((cached.expiresAtMs - Date.now()) / 1000),
      );
      return {
        accessToken: cached.accessToken,
        expiresAt: new Date(cached.expiresAtMs).toISOString(),
        expiresInSeconds: remainingSeconds,
      };
    }

    const existingPromise = this.inFlightRefreshes.get(userId);
    if (existingPromise) {
      return existingPromise;
    }

    const refreshPromise = this.refreshAndCacheAccessToken(userId).finally(
      () => {
        this.inFlightRefreshes.delete(userId);
      },
    );
    this.inFlightRefreshes.set(userId, refreshPromise);
    return refreshPromise;
  }

  async disconnectDrive(userId: string): Promise<{ disconnected: true }> {
    this.accessTokenCache.delete(userId);

    const user = await this.usersService.findByIdOrThrow(userId);
    const encryptedToken = user.googleRefreshTokenEncrypted;

    await this.usersService.update(userId, {
      googleRefreshTokenEncrypted: null,
      googleRefreshTokenUpdatedAt: null,
    });

    if (encryptedToken) {
      try {
        const refreshToken = this.decryptRefreshToken(encryptedToken);
        await fetch(GOOGLE_REVOKE_URL, {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({ token: refreshToken }).toString(),
        });
      } catch {
        // Best-effort remote revocation; local token is already cleared.
      }
    }

    return { disconnected: true };
  }

  private async refreshAndCacheAccessToken(
    userId: string,
  ): Promise<FreshDriveAccessTokenResponse> {
    const user = await this.usersService.findByIdOrThrow(userId);
    if (!user.googleRefreshTokenEncrypted) {
      throw new UnauthorizedException(
        'Google Drive is not connected for automatic access. Please reconnect Google Drive.',
      );
    }

    const { clientId, clientSecret } = this.requireOAuthCredentials();

    let refreshToken: string;
    try {
      refreshToken = this.decryptRefreshToken(user.googleRefreshTokenEncrypted);
    } catch {
      this.logger.warn(
        `Failed to decrypt stored Google refresh token for user ${userId}; clearing stale credential`,
      );
      await this.usersService.update(userId, {
        googleRefreshTokenEncrypted: null,
        googleRefreshTokenUpdatedAt: null,
      });
      throw new UnauthorizedException(
        'Stored Google Drive credentials need to be refreshed. Please reconnect Google Drive.',
      );
    }

    const body = new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      refresh_token: refreshToken,
      grant_type: 'refresh_token',
    });

    const res = await fetch(GOOGLE_TOKEN_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: body.toString(),
    });

    const data = (await res
      .json()
      .catch(() => ({}))) as GoogleTokenEndpointResponse;
    if (!res.ok || !data.access_token) {
      this.logger.warn(
        `Google refresh token grant failed (${res.status}) for user ${userId}: ${data.error ?? 'unknown'}`,
      );
      if (
        data.error === 'invalid_grant' ||
        res.status === 400 ||
        res.status === 401
      ) {
        this.accessTokenCache.delete(userId);
        await this.usersService.update(userId, {
          googleRefreshTokenEncrypted: null,
          googleRefreshTokenUpdatedAt: null,
        });
        throw new UnauthorizedException(
          'Google Drive connection expired or was revoked. Please reconnect Google Drive.',
        );
      }
      throw new BadGatewayException(
        'Unable to refresh Google Drive access token',
      );
    }

    if (data.refresh_token?.trim()) {
      await this.storeEncryptedRefreshToken(userId, data.refresh_token.trim());
    }

    const expiresInSeconds =
      typeof data.expires_in === 'number' && data.expires_in > 0
        ? data.expires_in
        : 3600;
    this.cacheAccessToken(userId, data.access_token, expiresInSeconds);

    const expiresAt = new Date(
      Date.now() + expiresInSeconds * 1000,
    ).toISOString();
    return {
      accessToken: data.access_token,
      expiresAt,
      expiresInSeconds,
    };
  }

  private getValidCachedToken(userId: string): CachedDriveToken | null {
    const cached = this.accessTokenCache.get(userId);
    if (!cached) {
      return null;
    }
    if (cached.expiresAtMs - Date.now() <= ACCESS_TOKEN_BUFFER_MS) {
      this.accessTokenCache.delete(userId);
      return null;
    }
    return cached;
  }

  private requireOAuthCredentials(): {
    clientId: string;
    clientSecret: string;
  } {
    const clientId =
      this.configService.get<string>('google.oauthClientId') ?? '';
    const clientSecret =
      this.configService.get<string>('google.oauthClientSecret') ?? '';
    if (!clientId || !clientSecret) {
      throw new ServiceUnavailableException(
        'Server-side Google OAuth client secret is not configured for offline Drive access',
      );
    }
    return { clientId, clientSecret };
  }

  private deriveEncryptionKey(): Buffer {
    const rawSecret =
      this.configService.get<string>('google.tokenEncryptionKey') ||
      this.configService.get<string>('jwt.refreshSecret') ||
      '';
    if (!rawSecret) {
      throw new ServiceUnavailableException(
        'Encryption key is not configured for Google Drive token storage',
      );
    }
    return Buffer.from(hkdfSync('sha256', rawSecret, HKDF_SALT, HKDF_INFO, 32));
  }
}
