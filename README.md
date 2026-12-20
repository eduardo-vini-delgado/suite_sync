# suite_sync

A multi-tenant hotel ERP built as a set of domain-isolated APIs in a single monorepo. The first service is `iam-api` (Identity & Access Management).

## Architecture & Decisions

| Document | Summary |
| --- | --- |
| [ADR-001](docs/adr/001-domain-isolated-apis-nestjs-fastify.md) | Domain-isolated APIs in a monorepo, with NestJS on Fastify |
| [ADR-002](docs/adr/002-iam-core-libraries-and-security-primitives.md) | Core libraries and security primitives for `iam-api` |
| [ADR-003](docs/adr/003-feature-scoped-layered-architecture.md) | Feature-scoped layered architecture inside each service |
| [RFC-001](docs/rfc/001-iam-login-plan.md) | Incremental implementation plan for the IAM login process |

## Current Status

- **Monorepo:** `pnpm` workspaces + `Turborepo`
- **Service:** `apps/iam-api` (NestJS + Fastify + Drizzle ORM + Zod + Argon2id + `nestjs-pino`)
- **Database:** PostgreSQL 16 with an isolated `iam` schema and separate roles:
  - `iam_owner` for migrations (and Drizzle Studio)
  - `iam_app` for runtime
- **Endpoints:**

| Method | Path | Description |
| --- | --- | --- |
| `GET` | `/health` | Liveness check |
| `POST` | `/auth/login` | v1: credential validation only, protected against timing attacks and user enumeration. No JWT or refresh token yet. |

`POST /auth/login` accepts a username or e-mail (case-insensitive) as `identifier`:

```json
{ "identifier": "jane.doe", "password": "..." }
```

It returns `200` with the user's `id`, `username` and `mustChangePassword`. A wrong password, an unknown user and an inactive user all get the same `401` response.

## Roadmap

| Cycle | Focus |
| --- | --- |
| 1. Minimal login | Credential validation (done), then tenant membership resolution and a short-lived JWT access token |
| 2. Stateful sessions | Redis, rotating refresh tokens with reuse detection, logout |
| 3. Edge hardening | Rate limiting, authentication audit log, asymmetric signing and a JWKS endpoint |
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

**`apps/iam-api/.env`** (used by the API and migrations):

```dotenv
NODE_ENV=development
PORT=3001
DATABASE_URL=postgres://iam_app:<IAM_APP_PASSWORD>@localhost:5432/<POSTGRES_DB>
DATABASE_MIGRATION_URL=postgres://iam_owner:<IAM_OWNER_PASSWORD>@localhost:5432/<POSTGRES_DB>
```

The role passwords must match `IAM_APP_PASSWORD` and `IAM_OWNER_PASSWORD` in the root `.env`. If you change `POSTGRES_PORT`, update both URLs.

### Database

From the repository root, start PostgreSQL:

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
| `pnpm test:e2e` | HTTP end-to-end tests | No |
| `pnpm test:int` | Integration tests against PostgreSQL | Yes (`pnpm db:up` and `pnpm db:migrate`) |

For Drizzle Studio, migration workflow and troubleshooting, see the [development setup guide](docs/dev-setup.md) (in Portuguese).
