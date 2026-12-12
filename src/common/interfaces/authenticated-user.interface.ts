export interface AuthenticatedUser {
  id: string;
  email: string;
}

export interface JwtAccessPayload {
  sub: string;
  email: string;
  type: 'access';
}

export interface JwtRefreshPayload {
  sub: string;
  email: string;
  jti: string;
  type: 'refresh';
}
