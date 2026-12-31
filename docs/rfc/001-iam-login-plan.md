# Implementation Plan: IAM — Login Process (Incremental Slices)

- **Service:** `apps/iam-api`
- **Bounded Context:** Identity & Access Management (IAM)
- **Process:** User Authentication (`Login`)
- **Tenancy Model:** Single-tenant with multiple branches
- **Strategy:** Tracer Bullet first, incremental security hardening without core rewrites.

## Architectural Principle

The `AuthService` (Application Layer) must depend only on **ports (interfaces)** for persistence, password hashing, token signing, and session storage (`UserAuthRepository`, `PasswordHasher`, `TokenProvider`, `SessionStore`). This guarantees that Stage 2 and Stage 3 plug in new infrastructure adapters without rewriting core authentication logic.

## Data Model — Branches

The system serves a single organization that operates several branches. There is no `tenant_id`; branch scope is expressed with `branch_id`.

- `iam.users`: accounts, owned by `iam-api`.
- `iam.branches`: local mirror of the branches owned by `branches-api`, to be fed by a queue. `id`, `name`, `is_active` and the audit columns come from the source, so none of them has a database default.
- `iam.user_branches`: which branches each user can access, owned by `iam-api`. Primary key `(user_id, branch_id)`, with foreign keys to `iam.users` and `iam.branches`. `is_active` defaults to `true`; access is revoked by setting it to `false`, never by deleting the row.

A user can access a branch only when both `user_branches.is_active` and `branches.is_active` are `true`.

## Stage 1 — Minimal Functional Login (Tracer Bullet)

**Goal:** End-to-end working authentication backed only by PostgreSQL.

### Infrastructure
- PostgreSQL 16 (schema `iam`) via Docker Compose.
- NestJS + Fastify (`@nestjs/platform-fastify`), Drizzle ORM, `argon2`, `jose`, `zod`, `nestjs-pino`.

### Scope
- Tables: `users`, `branches`, `user_branches`.
- Login has two steps. Endpoint `POST /auth/login`:
  - Validate input schema (`identifier`, `password`), where `identifier` is a username or an e-mail (case-insensitive).
  - Verify password using **Argon2id** (with constant-time / dummy hash check when no user matches the identifier to prevent user enumeration).
  - Return uniform `401 Invalid credentials` on any credential failure.
  - Resolve the user's active branches; answer `403` if there is none.
  - Return the branch list and a short-lived, single-use **pre-auth token** that grants no access.
- Endpoint `POST /auth/select-branch`:
  - Validate the pre-auth token and the user's access to the chosen `branchId`.
  - Issue short-lived **Access Token (JWT)** carrying the `branchId` claim.

### Explicitly Out of Scope
- Redis, Refresh Tokens, Rate Limiting, Audit Log table, JWKS endpoint.

### Acceptance Criteria
- Integration tests covering valid login, wrong password, non-existent identifier (username and e-mail), and resolution of active branches for a user with access to more than one.
- Identical error payload and comparable response latency for unknown identifier vs. wrong password.

## Stage 2 — Stateful Sessions & Refresh Token Rotation

**Goal:** Enable secure long-lived sessions with stolen-token detection.

### Infrastructure Added
- Redis 7 added to Docker Compose.

### Scope
- Implement `SessionStore` adapter on Redis.
- Issue opaque **Refresh Token** (`HttpOnly; Secure; SameSite=Strict` cookie), storing only its **SHA-256 hash** in Redis bound to a `family_id`.
- Endpoint `POST /auth/refresh`:
  - Rotate refresh token on every use.
  - Revalidate the branch access and keep the same `branchId`.
  - Detect reuse of already-rotated tokens and immediately revoke the entire `family_id` session tree.
- Endpoint `POST /auth/logout` to revoke the active token family.

### Acceptance Criteria
- Automated test proving that reusing an old refresh token invalidates the active session family and blocks subsequent refreshes.

## Stage 3 — Edge Hardening & Auditability

**Goal:** Protect the authentication boundary against abuse and establish compliance traceability.

### Scope
- Redis-backed **Rate Limiting Guard** keyed by both `IP` and `IP + identifier`.
- Append-only `auth_audit_logs` table in PostgreSQL recording login attempts, failures, lockouts, and token revocations (never storing passwords or raw tokens).
- Asymmetric signing (`EdDSA`/`RS256`) with `GET /.well-known/jwks.json` endpoint for stateless verification by downstream APIs (`booking-api`, `sales-api`).

### Acceptance Criteria
- Rate limit triggers `429 Too Many Requests` under brute-force simulation without blocking legitimate users on different IPs.
- Downstream verification test confirming a separate service can validate the JWT using only the JWKS public key.