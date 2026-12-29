export interface AccessTokenClaims {
  sub: string;
  iss: string;
  aud: string;
  iat: number;
  exp: number;
  jti: string;
  username: string;
  /** Sessão no Redis: fixo do login ao fim da sessão. */
  sid: string;
  // Próxima etapa: tenantId/branchId (multi-tenancy)
}

export interface AccessTokenResult {
  accessToken: string;
  tokenType: 'Bearer';
  expiresIn: number;
}

export interface PublicJwk {
  kty: 'OKP';
  crv: 'Ed25519';
  x: string;
  kid: string;
  alg: 'EdDSA';
  use: 'sig';
}
