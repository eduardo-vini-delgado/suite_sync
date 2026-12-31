import { createPrivateKey, createPublicKey, randomUUID } from 'node:crypto';
import { Injectable, type OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { type CryptoKey, type KeyObject, SignJWT, importJWK, importPKCS8, jwtVerify } from 'jose';
import type { Env } from '../../../config/env.schema.js';
import type {
  AccessTokenClaims,
  AccessTokenResult,
  PreAuthClaims,
  PreAuthTokenResult,
  PublicJwk,
} from './token.types.js';

const ALG = 'EdDSA';
const TYP = 'at+jwt';
const PRE_AUTH_TYP = 'pre-auth+jwt';

@Injectable()
export class TokenService implements OnModuleInit {
  private signingKey!: CryptoKey | KeyObject;
  private verifyKey!: CryptoKey | KeyObject | Uint8Array;
  private publicJwk!: PublicJwk;
  private issuer!: string;
  private audience!: string;
  private ttl!: number;
  private preAuthAudience!: string;
  private preAuthTtl!: number;
  private kid!: string;

  constructor(private readonly config: ConfigService<Env, true>) {}

  async onModuleInit() {
    this.issuer = this.config.get('JWT_ISSUER', { infer: true });
    this.audience = this.config.get('JWT_AUDIENCE', { infer: true });
    this.ttl = this.config.get('JWT_ACCESS_TTL_SEC', { infer: true });
    // `aud` próprio: um consumidor que não confira o `typ` ainda recusa o pre-auth.
    this.preAuthAudience = `${this.audience}:pre-auth`;
    this.preAuthTtl = this.config.get('JWT_PRE_AUTH_TTL_SEC', { infer: true });
    this.kid = this.config.get('JWT_KEY_ID', { infer: true });

    // O PEM fica só em variável local: não é guardado em campo da classe.
    const pem = Buffer.from(
      this.config.get('JWT_PRIVATE_KEY', { infer: true }),
      'base64',
    ).toString('utf8');
    this.signingKey = await importPKCS8(pem, ALG);

    const { kty, crv, x } = createPublicKey(createPrivateKey(pem)).export({
      format: 'jwk',
    });
    this.publicJwk = {
      kty: kty as 'OKP',
      crv: crv as 'Ed25519',
      x: x as string,
      kid: this.kid,
      alg: ALG,
      use: 'sig',
    };
    this.verifyKey = await importJWK(this.publicJwk, ALG);
  }

  async issuePreAuthToken(userId: string): Promise<PreAuthTokenResult> {
    const preAuthToken = await new SignJWT()
      .setProtectedHeader({ alg: ALG, kid: this.kid, typ: PRE_AUTH_TYP })
      .setSubject(userId)
      .setIssuer(this.issuer)
      .setAudience(this.preAuthAudience)
      .setIssuedAt()
      .setExpirationTime(`${this.preAuthTtl}s`)
      .setJti(randomUUID())
      .sign(this.signingKey);

    return { preAuthToken, tokenType: 'Bearer', expiresIn: this.preAuthTtl };
  }

  async verifyPreAuthToken(token: string): Promise<PreAuthClaims> {
    const { payload } = await jwtVerify(token, this.verifyKey, {
      issuer: this.issuer,
      audience: this.preAuthAudience,
      algorithms: [ALG],
      typ: PRE_AUTH_TYP,
      requiredClaims: ['sub', 'iss', 'aud', 'iat', 'exp', 'jti'],
    });

    return payload as unknown as PreAuthClaims;
  }

  async issueAccessToken(
    user: { id: string; username: string },
    sid: string,
    branchId: string,
  ): Promise<AccessTokenResult> {
    const accessToken = await new SignJWT({
      username: user.username,
      sid,
      branchId,
    })
      .setProtectedHeader({ alg: ALG, kid: this.kid, typ: TYP })
      .setSubject(user.id)
      .setIssuer(this.issuer)
      .setAudience(this.audience)
      .setIssuedAt()
      .setExpirationTime(`${this.ttl}s`)
      .setJti(randomUUID())
      .sign(this.signingKey);

    return { accessToken, tokenType: 'Bearer', expiresIn: this.ttl };
  }

  async verifyAccessToken(token: string): Promise<AccessTokenClaims> {
    const { payload } = await jwtVerify(token, this.verifyKey, {
      issuer: this.issuer,
      audience: this.audience,
      algorithms: [ALG],
      typ: TYP,
      requiredClaims: [
        'sub',
        'iss',
        'aud',
        'iat',
        'exp',
        'jti',
        'username',
        'sid',
        'branchId',
      ],
    });

    return payload as unknown as AccessTokenClaims;
  }

  getJwks(): { keys: [PublicJwk] } {
    return { keys: [{ ...this.publicJwk }] };
  }
}
