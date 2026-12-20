# Implementation Plan: IAM — Login Process (Incremental Slices)

- **Service:** `apps/iam-api`
- **Bounded Context:** Identity & Access Management (IAM)
- **Process:** User Authentication (`Login`)
- **Strategy:** Tracer Bullet first, incremental security hardening without core rewrites.

## Architectural Principle

The `AuthService` (Application Layer) must depend only on **ports (interfaces)** for persistence, password hashing, token signing, and session storage (`UserAuthRepository`, `PasswordHasher`, `TokenProvider`, `SessionStore`). This guarantees that Stage 2 and Stage 3 plug in new infrastructure adapters without rewriting core authentication logic.

## Stage 1 — Minimal Functional Login (Tracer Bullet)

**Goal:** End-to-end working authentication backed only by PostgreSQL.

### Infrastructure
- PostgreSQL 16 (schema `iam`) via Docker Compose.
- NestJS + Fastify (`@nestjs/platform-fastify`), Drizzle ORM, `argon2`, `jose`, `zod`, `nestjs-pino`.

### Scope
- Tables: `organizations`, `tenants`, `users`, `tenant_memberships`.
- Endpoint `POST /auth/login`:
  - Validate input schema (`email`, `password`).
  - Verify password using **Argon2id** (with constant-time / dummy hash check when email is not found to prevent user enumeration).
  - Return uniform `401 Invalid credentials` on any credential failure.
  - Resolve user memberships (`tenant_id` and `role`).
  - Issue short-lived **Access Token (JWT)**.

### Explicitly Out of Scope
- Redis, Refresh Tokens, Rate Limiting, Audit Log table, JWKS endpoint.

### Acceptance Criteria
- Integration tests covering valid login, wrong password, non-existent email, and multi-tenant membership resolution.
- Identical error payload and comparable response latency for unknown email vs. wrong password.

## Stage 2 — Stateful Sessions & Refresh Token Rotation

**Goal:** Enable secure long-lived sessions with stolen-token detection.

### Infrastructure Added
- Redis 7 added to Docker Compose.

### Scope
- Implement `SessionStore` adapter on Redis.
- Issue opaque **Refresh Token** (`HttpOnly; Secure; SameSite=Strict` cookie), storing only its **SHA-256 hash** in Redis bound to a `family_id`.
- Endpoint `POST /auth/refresh`:
  - Rotate refresh token on every use.
  - Detect reuse of already-rotated tokens and immediately revoke the entire `family_id` session tree.
- Endpoint `POST /auth/logout` to revoke the active token family.

### Acceptance Criteria
- Automated test proving that reusing an old refresh token invalidates the active session family and blocks subsequent refreshes.

## Stage 3 — Edge Hardening & Auditability

**Goal:** Protect the authentication boundary against abuse and establish compliance traceability.

### Scope
- Redis-backed **Rate Limiting Guard** keyed by both `IP` and `IP + email`.
- Append-only `auth_audit_logs` table in PostgreSQL recording login attempts, failures, lockouts, and token revocations (never storing passwords or raw tokens).
- Asymmetric signing (`EdDSA`/`RS256`) with `GET /.well-known/jwks.json` endpoint for stateless verification by downstream APIs (`booking-api`, `sales-api`).

### Acceptance Criteria
- Rate limit triggers `429 Too Many Requests` under brute-force simulation without blocking legitimate users on different IPs.
- Downstream verification test confirming a separate service can validate the JWT using only the JWKS public key.