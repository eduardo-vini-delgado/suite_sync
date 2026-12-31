import { createPrivateKey } from 'node:crypto';
import { z } from 'zod';

const positiveInt = (fallback: number) =>
    z.coerce.number().int().positive().default(fallback);

// Vazio = não confiar em X-Forwarded-For. Aceita só IPs/CIDRs: `true` permitiria forjar o IP.
export const trustProxySchema = z
    .string()
    .default('')
    .transform((value) =>
        value
            .split(',')
            .map((entry) => entry.trim())
            .filter(Boolean),
    )
    .pipe(z.array(z.union([z.ipv4(), z.ipv6(), z.cidrv4(), z.cidrv6()])))
    .transform((list) => (list.length > 0 ? list : false));

const JWT_KEY_ERROR =
    'JWT_PRIVATE_KEY inválida: esperado PKCS#8 Ed25519 em base64';

// A mensagem nunca inclui o valor da variável.
export const jwtPrivateKeySchema = z.string().superRefine((value, ctx) => {
    try {
        const pem = Buffer.from(value, 'base64').toString('utf8');
        const key = createPrivateKey({ key: pem, format: 'pem' });
        if (key.asymmetricKeyType !== 'ed25519') throw new Error();
    } catch {
        ctx.addIssue({ code: 'custom', message: JWT_KEY_ERROR });
    }
});

export const envSchema = z
  .object({
      NODE_ENV: z
          .enum(['development', 'test', 'production'])
          .default('development'),
      PORT: z.coerce.number().int().positive().default(3001),
      DATABASE_URL: z.string().min(1),
      DATABASE_MIGRATION_URL: z.string().min(1),
      REDIS_URL: z.url({ protocol: /^rediss?$/ }),
      TRUST_PROXY: trustProxySchema,
      JWT_ISSUER: z.string().min(1).default('suite-sync-iam'),
      JWT_AUDIENCE: z.string().min(1).default('suite-sync-api'),
      JWT_ACCESS_TTL_SEC: z.coerce.number().int().positive().max(3600).default(900),
      // Token entre o login e a seleção de filial: não dura mais que um access token padrão.
      JWT_PRE_AUTH_TTL_SEC: z.coerce.number().int().positive().max(900).default(300),
      JWT_KEY_ID: z.string().regex(/^[A-Za-z0-9._-]{1,64}$/),
      JWT_PRIVATE_KEY: jwtPrivateKeySchema,
      RATE_LIMIT_GLOBAL_MAX: positiveInt(120),
      RATE_LIMIT_GLOBAL_WINDOW_SEC: positiveInt(60),
      RATE_LIMIT_STRICT_IP_MAX: positiveInt(20),
      RATE_LIMIT_STRICT_IP_WINDOW_SEC: positiveInt(60),
      RATE_LIMIT_STRICT_ACCOUNT_MAX: positiveInt(5),
      RATE_LIMIT_STRICT_ACCOUNT_WINDOW_SEC: positiveInt(900),
      REFRESH_TOKEN_TTL_SEC: z.coerce
          .number()
          .int()
          .positive()
          .max(2_592_000)
          .default(604_800),
      // 0 desliga a tolerância a requisições paralelas.
      REFRESH_REUSE_GRACE_SEC: z.coerce.number().int().min(0).max(60).default(10),
      REFRESH_COOKIE_NAME: z
          .string()
          .regex(/^[A-Za-z0-9_-]{1,64}$/)
          .default('suite_sync_rt'),
      REFRESH_COOKIE_SAMESITE: z.enum(['strict', 'lax']).default('strict'),
      // z.coerce.boolean() converteria a string "false" em true.
      COOKIE_SECURE: z.stringbool().default(true),
    })
    .superRefine((env, ctx) => {
        if (env.NODE_ENV === 'production' && !env.COOKIE_SECURE) {
            ctx.addIssue({
                code: 'custom',
                path: ['COOKIE_SECURE'],
                message: 'não pode ser false em production',
            });
        }
    });

export type Env = z.infer<typeof envSchema>;

export function validateEnv(config: Record<string, unknown>): Env {
    const parsed = envSchema.safeParse(config);

    if (!parsed.success) {
        const details = parsed.error.issues
            .map((issue) => `${issue.path.join('.')}: ${issue.message}`)
            .join('; ');
        throw new Error(`Invalid environment variables: ${details}`);
    }

    return parsed.data;
}