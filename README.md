# suite_sync

A single-tenant hotel ERP for multiple branches, built as a set of domain-isolated APIs in a single monorepo. The first service is `iam-api` (Identity & Access Management).

## Architecture & Decisions

| Document | Summary |
| --- | --- |
| [ADR-001](docs/adr/001-domain-isolated-apis-nestjs-fastify.md) | Domain-isolated APIs in a monorepo, with NestJS on Fastify |
| [ADR-002](docs/adr/002-iam-core-libraries-and-security-primitives.md) | Core libraries and security primitives for `iam-api` |
| [ADR-003](docs/adr/003-feature-scoped-layered-architecture.md) | Feature-scoped layered architecture inside each service |
| [ADR-004](docs/adr/004-frontend-spa-feature-scoped-architecture.md) | Single SPA for the frontend, organized by feature |
| [RFC-001](docs/rfc/001-iam-login-plan.md) | Incremental implementation plan for the IAM login process |

## Current Status

- **Monorepo:** `pnpm` workspaces + `Turborepo`
- **Service:** `apps/iam-api` (NestJS + Fastify + Drizzle ORM + Zod + Argon2id + `nestjs-pino`)
- **Frontend:** `apps/web` (Vite + React + TypeScript). Scaffold only, no screens yet. `pnpm dev` in `apps/web` serves it on `http://localhost:5173` and forwards `/auth/*` to `iam-api`.
- **Database:** PostgreSQL 16 with an isolated `iam` schema and separate roles:
  - `iam_owner` for migrations (and Drizzle Studio)
  - `iam_app` for runtime
- **Redis:** Redis 7 (password-protected, bound to `127.0.0.1`), used for rate limiting and sessions. An optional redis-commander UI for inspecting keys and TTLs starts with `pnpm redis:ui` (stop it with `pnpm redis:ui:stop`).
- **Rate limiting:** a reusable guard backed by Redis, configured through the `RATE_LIMIT_*` variables. When the limit is hit, the API answers `429` with a `Retry-After` header.
- **Endpoints:**

| Method | Path | Description |
| --- | --- | --- |
| `GET` | `/health` | Liveness check (not rate limited) |
| `POST` | `/auth/login` | Step 1: validates credentials, protected against timing attacks and user enumeration, and returns a pre-auth token plus the user's active branches. Rate limited per IP and per account. |
| `POST` | `/auth/select-branch` | Step 2: opens a session for the chosen branch: EdDSA-signed JWT access token plus a refresh token cookie |
| `POST` | `/auth/refresh` | Rotates the refresh token cookie and issues a new access token |
| `POST` | `/auth/logout` | Revokes the session and clears the cookie |
| `GET` | `/.well-known/jwks.json` | Public key set (JWKS) to verify access tokens |

### Two-step login

`POST /auth/login` accepts a username or e-mail (case-insensitive) as `identifier`:

```json
{ "identifier": "jane.doe", "password": "..." }
```

It returns `200` with `preAuthToken`, `tokenType: "Bearer"`, `expiresIn` (seconds), the `user` (`id`, `username`, `mustChangePassword`) and `branches` (`id`, `name`). No session is created and no cookie is sent. A wrong password, an unknown user and an inactive user all get the same `401` response. With the right password but no active branch, the answer is `403`.

The second step is required even with a single branch. `POST /auth/select-branch` takes the pre-auth token in `Authorization: Bearer <preAuthToken>` and the chosen branch:

```json
{ "branchId": "<uuid>" }
```

It returns `200` with `accessToken` (JWT signed with Ed25519), `tokenType`, `expiresIn`, `user` and `branch`, and sets the refresh token cookie (see below); the refresh token is never in the body. The pre-auth token is single-use and lasts `JWT_PRE_AUTH_TTL_SEC` (default `300`, at most `900`).

| Status | When |
| --- | --- |
| `400` | `branchId` missing or not a UUID |
| `401` | Pre-auth token missing, invalid, expired or already used, or the user is no longer active. Log in again |
| `403` | No access to that branch. The token is not consumed, so another branch can be chosen |

Both responses are sent with `Cache-Control: no-store`.

### Access token contract

Domain APIs verify the access token locally with the JWKS and must:

- require `typ: at+jwt` in the header and check `iss` and `aud` (`JWT_AUDIENCE`). The pre-auth token is signed with the same key, with `typ: pre-auth+jwt` and `aud: <JWT_AUDIENCE>:pre-auth`, and grants no access;
- take the branch from the `branchId` claim, **never** from a client parameter.

Claims: `sub`, `username`, `sid`, `branchId`, `iss`, `aud`, `iat`, `exp` and `jti`.

Login attempts are limited per IP and per account (defaults: 20 per minute per IP, 5 per 15 minutes per account). The per-account counter is reset after a successful login. Rate limiting (`RateLimitGuard`) is **fail-open**: if Redis is unavailable, requests are allowed and the failure is logged.

The session layer (`SessionService`) is the opposite, **fail-closed**: when Redis is unavailable, login, branch selection, refresh and logout answer `503` and no token is issued. The only exception is a logout without a valid cookie, which has nothing to revoke and answers `204`. Access tokens already issued keep working until they expire.

### Sessions and refresh token

Each user has **one active session**: choosing a branch revokes the previous one (validating the password alone does not). The session is bound to that branch; to switch branches, log in again. The refresh token is opaque, only its hashes are stored in Redis, and it travels in a cookie:

```
suite_sync_rt=<token>; Max-Age=604800; Path=/auth; HttpOnly; Secure; SameSite=Strict
```

The access token carries the session id in the `sid` claim and the branch in `branchId`. Both endpoints below take no body and no `Authorization` header, only the cookie.

- `POST /auth/refresh` returns `200` with `accessToken`, `tokenType`, `expiresIn`, `user` and `branch`, and sets a new cookie. It revalidates the user and the branch access: if either was deactivated, the session is revoked. Parallel requests that still carry the previous token within `REFRESH_REUSE_GRACE_SEC` get a `200` without `Set-Cookie`. Reusing an old token after that revokes the session. Every `401` (`Sessão inválida ou expirada`) clears the cookie.
- `POST /auth/logout` returns `204` and clears the cookie. It is idempotent. On a `503` the cookie is kept so the client can retry, and the client should show the error: the user is still signed in.

The session lifetime is **absolute**: it ends `REFRESH_TOKEN_TTL_SEC` after the login, and rotating does not extend it.

Revocation acts on the **refresh** token. Services verify access tokens locally with the JWKS, so an access token from a revoked session stays valid until it expires (`JWT_ACCESS_TTL_SEC`, 15 minutes by default).

| Variable | Default | Notes |
| --- | --- | --- |
| `JWT_PRE_AUTH_TTL_SEC` | `300` | Time to choose a branch, at most `900` |
| `REFRESH_TOKEN_TTL_SEC` | `604800` | Session lifetime, at most 30 days |
| `REFRESH_REUSE_GRACE_SEC` | `10` | `0` to `60`; `0` disables the grace window |
| `REFRESH_COOKIE_NAME` | `suite_sync_rt` | |
| `REFRESH_COOKIE_SAMESITE` | `strict` | `strict` or `lax`. Front end and API must be same-site |
| `COOKIE_SECURE` | `true` | Set `false` only for local HTTP. The API refuses to boot with `false` in `production` |

## Roadmap

| Cycle | Focus |
| --- | --- |
| 1. Minimal login | Credential validation and short-lived JWT access token (done), then active branch selection (done) |
| 2. Stateful sessions | Redis, single session per user, rotating refresh tokens with reuse detection, logout (done) |
| 3. Edge hardening | Rate limiting (done for login), asymmetric signing and a JWKS endpoint (done), then authentication audit log |
| 4. Domain expansion | Further bounded-context APIs (booking, sales, people, BI), shared contracts and an API gateway |

Cycles 1–3 are detailed in [RFC-001](docs/rfc/001-iam-login-plan.md); cycle 4 follows the direction set in [ADR-001](docs/adr/001-domain-isolated-apis-nestjs-fastify.md).

## Getting Started

### Prerequisites

- Node.js 26 LTS (see [.nvmrc](.nvmrc))
- pnpm
- Docker, with Docker Compose

### Install

```bash
pnpm install
```

### Environment variables

Two `.env` files are needed.

**Root `.env`** (used by Docker Compose): copy [.env.example](.env.example) and fill in the values.

```bash
cp .env.example .env
```

The root `.env` also defines `REDIS_PASSWORD`, `REDIS_PORT` and `REDIS_COMMANDER_PORT`.

**`apps/iam-api/.env`** (used by the API and migrations): copy [apps/iam-api/.env.example](apps/iam-api/.env.example) and fill in the passwords.

```dotenv
NODE_ENV=development
PORT=3001
DATABASE_URL=postgres://iam_app:<IAM_APP_PASSWORD>@localhost:5432/<POSTGRES_DB>
DATABASE_MIGRATION_URL=postgres://iam_owner:<IAM_OWNER_PASSWORD>@localhost:5432/<POSTGRES_DB>
REDIS_URL=redis://:<REDIS_PASSWORD>@localhost:6379

# Rate limiting (MAX = requests, WINDOW_SEC = window in seconds). Optional: defaults below.
RATE_LIMIT_GLOBAL_MAX=120
RATE_LIMIT_GLOBAL_WINDOW_SEC=60
RATE_LIMIT_STRICT_IP_MAX=20
RATE_LIMIT_STRICT_IP_WINDOW_SEC=60
RATE_LIMIT_STRICT_ACCOUNT_MAX=5
RATE_LIMIT_STRICT_ACCOUNT_WINDOW_SEC=900

# Comma-separated IPs/CIDRs of trusted proxies. Empty = ignore X-Forwarded-For.
TRUST_PROXY=

# Sessions (optional: defaults in "Sessions and refresh token"). COOKIE_SECURE=false only for local HTTP.
COOKIE_SECURE=false

# Access token (EdDSA). JWT_ISSUER, JWT_AUDIENCE, JWT_ACCESS_TTL_SEC (max 3600) and JWT_PRE_AUTH_TTL_SEC (max 900) are optional.
JWT_KEY_ID=<kid>
JWT_PRIVATE_KEY=<PKCS#8 PEM in base64, single line>
```

Generate the signing key once (it prints only the two variables; append them to `apps/iam-api/.env`):

```bash
node -e "
const { generateKeyPairSync, randomBytes } = require('node:crypto');
const { privateKey } = generateKeyPairSync('ed25519');
const pem = privateKey.export({ type: 'pkcs8', format: 'pem' });
console.log('JWT_KEY_ID=iam-' + new Date().toISOString().slice(0, 10) + '-' + randomBytes(3).toString('hex'));
console.log('JWT_PRIVATE_KEY=' + Buffer.from(pem).toString('base64'));
" >> apps/iam-api/.env
```

The public key is derived from the private one at boot and served at `/.well-known/jwks.json`. Never commit or log `JWT_PRIVATE_KEY`.

The passwords must match `IAM_APP_PASSWORD`, `IAM_OWNER_PASSWORD` and `REDIS_PASSWORD` in the root `.env`. If you change `POSTGRES_PORT` or `REDIS_PORT`, update the URLs. `REDIS_URL` is required; the `RATE_LIMIT_*` variables fall back to the defaults shown. Behind a reverse proxy, list the proxy's IPs in `TRUST_PROXY`, otherwise every client appears with the proxy's IP.

### Database and Redis

From the repository root, start PostgreSQL and Redis:

```bash
pnpm db:up
```

Then apply the migrations:

```bash
cd apps/iam-api
pnpm db:migrate
```

The roles and the `iam` schema are created only when the database volume is first initialized. If you change the role passwords afterwards, recreate the volume with `docker compose down -v` (**this deletes all local data**).

### Run

From `apps/iam-api`:

```bash
pnpm dev
```

The API listens on `http://localhost:3001`. Alternatively, `pnpm start:all` from the repository root starts the database and every app.

### Tests

Run these from `apps/iam-api`:

| Command | Scope | Needs a database |
| --- | --- | --- |
| `pnpm test` | Unit tests | No |
| `pnpm test:e2e` | HTTP end-to-end tests (use a fake Redis) | No |
| `pnpm test:int` | Integration tests against PostgreSQL and Redis | Yes (`pnpm db:up` and `pnpm db:migrate`) |

For Drizzle Studio, migration workflow and troubleshooting, see the [development setup guide](docs/dev-setup.md) (in Portuguese).
