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
  /** Filial escolhida no login: fixa durante a sessão. */
  branchId: string;
}

/** Prova a senha entre o login e a seleção de filial. Não dá acesso a nada. */
export interface PreAuthClaims {
  sub: string;
  iss: string;
  aud: string;
  iat: number;
  exp: number;
  jti: string;
}

export interface PreAuthTokenResult {
  preAuthToken: string;
  tokenType: 'Bearer';
  expiresIn: number;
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
