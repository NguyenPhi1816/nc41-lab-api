import { UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { UsersService } from '../users/users.service';
import { GoogleDriveTokenService } from './google-drive-token.service';

describe('GoogleDriveTokenService', () => {
  const userId = '11111111-1111-4111-8111-111111111111';
  let service: GoogleDriveTokenService;
  let usersService: {
    findById: jest.Mock;
    findByIdOrThrow: jest.Mock;
    update: jest.Mock;
  };
  let configService: ConfigService;
  let fetchSpy: jest.SpyInstance<
    ReturnType<typeof fetch>,
    Parameters<typeof fetch>
  >;

  const mockJsonResponse = (body: unknown, ok = true, status = 200): Response =>
    ({
      ok,
      status,
      json: () => Promise.resolve(body),
      text: () => Promise.resolve(JSON.stringify(body)),
      headers: new Headers(),
    }) as Response;

  beforeEach(() => {
    usersService = {
      findById: jest.fn(),
      findByIdOrThrow: jest.fn(),
      update: jest.fn().mockResolvedValue({}),
    };

    configService = new ConfigService({
      jwt: {
        refreshSecret: 'test-jwt-refresh-secret-at-least-32-chars',
      },
      google: {
        oauthClientId: '379648455989-test.apps.googleusercontent.com',
        oauthClientSecret: 'GOCSPX-test-server-secret-value',
        tokenEncryptionKey: 'test-dedicated-aes-256-gcm-encryption-key-32',
      },
    });

    service = new GoogleDriveTokenService(
      configService,
      usersService as unknown as UsersService,
    );

    fetchSpy = jest.spyOn(globalThis, 'fetch');
  });

  afterEach(() => {
    fetchSpy.mockRestore();
  });

  it('encrypts and decrypts refresh tokens with AES-256-GCM and rejects tampered ciphertext', () => {
    const rawRefreshToken = '1//0gTestGoogleRefreshToken_abc123XYZ';
    const encryptedA = service.encryptRefreshToken(rawRefreshToken);
    const encryptedB = service.encryptRefreshToken(rawRefreshToken);

    expect(encryptedA).not.toBe(rawRefreshToken);
    expect(encryptedA).not.toBe(encryptedB); // Fresh random IV per call
    expect(service.decryptRefreshToken(encryptedA)).toBe(rawRefreshToken);
    expect(service.decryptRefreshToken(encryptedB)).toBe(rawRefreshToken);

    const parts = encryptedA.split(':');
    const tampered = [parts[0], parts[1], parts[2], `${parts[3]}A`].join(':');
    expect(() => service.decryptRefreshToken(tampered)).toThrow();
  });

  it('exchanges GIS popup authorization code using redirect_uri=postmessage', async () => {
    fetchSpy.mockResolvedValueOnce(
      mockJsonResponse({
        access_token: 'ya29.fresh_access_token',
        refresh_token: '1//0g_permanent_refresh_token',
        expires_in: 3600,
        scope: 'openid email profile https://www.googleapis.com/auth/drive.file',
      }),
    );

    const result = await service.exchangeAuthorizationCode(
      '4/0AY0e-g7_sample_gis_code',
    );

    expect(result).toEqual({
      accessToken: 'ya29.fresh_access_token',
      refreshToken: '1//0g_permanent_refresh_token',
      expiresInSeconds: 3600,
      scope: 'openid email profile https://www.googleapis.com/auth/drive.file',
    });

    const init = fetchSpy.mock.calls[0]?.[1];
    const body = typeof init?.body === 'string' ? init.body : '';
    expect(body).toContain('redirect_uri=postmessage');
    expect(body).toContain('grant_type=authorization_code');
  });

  it('coalesces concurrent refresh requests and caches the refreshed access token', async () => {
    const encrypted = service.encryptRefreshToken(
      '1//0g_stored_refresh_token',
    );
    usersService.findByIdOrThrow.mockResolvedValue({
      id: userId,
      googleRefreshTokenEncrypted: encrypted,
    });

    fetchSpy.mockResolvedValueOnce(
      mockJsonResponse({
        access_token: 'ya29.refreshed_access_token',
        expires_in: 3600,
      }),
    );

    const [t1, t2, t3] = await Promise.all([
      service.resolveAccessToken(userId),
      service.resolveAccessToken(userId),
      service.resolveAccessToken(userId),
    ]);

    expect(t1).toBe('ya29.refreshed_access_token');
    expect(t2).toBe('ya29.refreshed_access_token');
    expect(t3).toBe('ya29.refreshed_access_token');
    expect(fetchSpy).toHaveBeenCalledTimes(1);

    // Subsequent call uses in-memory cache
    const cachedToken = await service.resolveAccessToken(userId);
    expect(cachedToken).toBe('ya29.refreshed_access_token');
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it('clears stored refresh token when Google rejects it with invalid_grant', async () => {
    const encrypted = service.encryptRefreshToken(
      '1//0g_revoked_refresh_token',
    );
    usersService.findByIdOrThrow.mockResolvedValue({
      id: userId,
      googleRefreshTokenEncrypted: encrypted,
    });

    fetchSpy.mockResolvedValueOnce(
      mockJsonResponse({ error: 'invalid_grant' }, false, 400),
    );

    await expect(service.resolveAccessToken(userId)).rejects.toThrow(
      UnauthorizedException,
    );

    expect(usersService.update).toHaveBeenCalledWith(userId, {
      googleRefreshTokenEncrypted: null,
      googleRefreshTokenUpdatedAt: null,
    });
  });

  it('disconnects Google Drive, clears DB credential, and revokes remotely', async () => {
    const encrypted = service.encryptRefreshToken('1//0g_token_to_revoke');
    usersService.findByIdOrThrow.mockResolvedValue({
      id: userId,
      googleRefreshTokenEncrypted: encrypted,
    });
    fetchSpy.mockResolvedValueOnce(mockJsonResponse({}, true, 200));

    const res = await service.disconnectDrive(userId);
    expect(res).toEqual({ disconnected: true });
    expect(usersService.update).toHaveBeenCalledWith(userId, {
      googleRefreshTokenEncrypted: null,
      googleRefreshTokenUpdatedAt: null,
    });
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });
});
