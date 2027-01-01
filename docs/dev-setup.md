# Ambiente de desenvolvimento

Passo a passo para subir o banco, aplicar as migrations, rodar a `iam-api` e abrir o Drizzle Studio.

## Pré-requisitos

- Node (versão do `.nvmrc`) e pnpm
- Docker Desktop em execução
- Dependências instaladas: `pnpm install` na raiz

## Variáveis de ambiente

| Arquivo | Variáveis |
| --- | --- |
| `.env` (raiz) | `POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_DB`, `POSTGRES_PORT`, `IAM_OWNER_PASSWORD`, `IAM_APP_PASSWORD`, `REDIS_PASSWORD`, `REDIS_PORT` |
| `apps/iam-api/.env` | `NODE_ENV`, `PORT`, `DATABASE_URL`, `DATABASE_MIGRATION_URL`, `REDIS_URL`, `JWT_KEY_ID`, `JWT_PRIVATE_KEY` (opcionais: `TRUST_PROXY`, `RATE_LIMIT_*`, `REFRESH_*`, `COOKIE_SECURE`, `JWT_ISSUER`, `JWT_AUDIENCE`, `JWT_ACCESS_TTL_SEC`, `JWT_PRE_AUTH_TTL_SEC`) |

Use como modelo o `.env.example` da raiz e o `apps/iam-api/.env.example`.

`JWT_KEY_ID` e `JWT_PRIVATE_KEY` são obrigatórias: sem elas a API não sobe. O comando para gerar o par está no [README](../README.md#environment-variables) (rode no Git Bash). Os padrões das opcionais são `suite-sync-iam` (`JWT_ISSUER`), `suite-sync-api` (`JWT_AUDIENCE`) e `900` segundos (`JWT_ACCESS_TTL_SEC`, máximo `3600`). `JWT_PRE_AUTH_TTL_SEC` (tempo para escolher a filial) vale `300` por padrão, máximo `900`.

As senhas aparecem em dois lugares e precisam ser iguais:

- `IAM_OWNER_PASSWORD` (raiz) e a senha em `DATABASE_MIGRATION_URL` (`iam_owner`)
- `IAM_APP_PASSWORD` (raiz) e a senha em `DATABASE_URL` (`iam_app`)
- `REDIS_PASSWORD` (raiz) e a senha em `REDIS_URL` (`redis://:<senha>@localhost:6379`). Use hexadecimal

O `docker compose` sobe o Postgres e o Redis. A `iam-api` roda direto na máquina, com `pnpm dev`, e conecta no banco via `localhost`.

## Primeira vez (ou depois de recriar o volume)

```powershell
# 1. Na raiz: sobe só o Postgres (o init.sh cria as roles e o schema iam)
pnpm db:up

# 2. Em apps/iam-api: aplica as migrations
cd apps/iam-api
pnpm db:migrate

# 3. Na raiz: sobe tudo
pnpm start:all
```

O `db:migrate` só precisa do Postgres no ar. Pode rodar com o `start:all` já em execução, em outro terminal, sem reiniciar a API.

## Dia a dia

Os dados ficam no volume do Docker e sobrevivem a reinícios. Não precisa migrar de novo.

```powershell
# Na raiz: sobe o Postgres e todas as apps (docker compose + turbo run dev)
pnpm start:all    # iam-api em http://localhost:3001 e web em http://localhost:5173

# Opcional, em outro terminal, em apps/iam-api: Drizzle Studio
pnpm db:studio    # https://local.drizzle.studio
```

Alternativa, para subir só uma app:

```powershell
# Na raiz
docker compose up -d --wait

# Em apps/iam-api
cd apps/iam-api
pnpm dev
```

Rode o `pnpm db:migrate` só quando:

- recriar o volume (`docker compose down -v`), porque o banco volta vazio;
- aparecer uma migration nova, sua (depois do `db:generate`) ou de um `git pull`.

O `db:migrate` é idempotente: aplica só o que ainda não está em `iam.__drizzle_migrations`. Rodar sem migration nova não faz nada.

Notas:

- O Studio não depende da API. Só precisa do Postgres e do `db:migrate`.
- O Studio conecta como `iam_owner` (`DATABASE_MIGRATION_URL`). A API conecta como `iam_app` (`DATABASE_URL`).
- Alguns navegadores (Brave, Safari) bloqueiam `local.drizzle.studio` por acessar localhost. Se a página não abrir, libere o acesso ou use outro navegador.

## Filiais: carga manual

Enquanto não há o consumidor que sincroniza `iam.branches`, um usuário sem filial recebe `403` no login. Crie a filial e o vínculo pelo Drizzle Studio ou pelo `psql` (troque `MARIA` pelo username):

```sql
WITH branch AS (
  INSERT INTO iam.branches (id, name, is_active, created_at, created_by, updated_at, updated_by)
  VALUES (gen_random_uuid(), 'Matriz', true,
          now(), '00000000-0000-0000-0000-000000000000',
          now(), '00000000-0000-0000-0000-000000000000')
  RETURNING id
)
INSERT INTO iam.user_branches (user_id, branch_id, created_by, updated_by)
SELECT u.id, branch.id, u.id, u.id
FROM iam.users u, branch
WHERE upper(u.username) = 'MARIA';
```

Para revogar o acesso, use `is_active = false`; não apague a linha.

## Redis: rate limiting e sessões

### Rate limiting

| Tier | Padrão | Onde vale |
| --- | --- | --- |
| `GLOBAL` | 120 por 60 s, por IP | rotas sem `@RateLimit`, como `POST /auth/select-branch` (`/health` é isento) |
| `STRICT_IP` | 20 por 60 s, por IP | `POST /auth/login` |
| `STRICT_ACCOUNT` | 5 por 900 s, por IP + identificador | `POST /auth/login`; zera no `200` |

Cada tier tem `RATE_LIMIT_<TIER>_MAX` e `RATE_LIMIT_<TIER>_WINDOW_SEC`. Com o Redis fora, as requisições são permitidas (fail-open) e um log `error` é registrado.

`TRUST_PROXY` fica vazio em desenvolvimento. Atrás de um proxy ou gateway, informe os IPs/CIDRs dele, separados por vírgula. Sem isso, todos os clientes contam como o IP do proxy.

### Sessões

O `SessionService` é fail-closed: com o Redis fora, login, select-branch, refresh e logout (com cookie) respondem `503`. O rate limit continua fail-open.

| Chave | Conteúdo | TTL |
| --- | --- | --- |
| `auth:session:<sid>` | hash com `userId`, `branchId` e os hashes do refresh token | `REFRESH_TOKEN_TTL_SEC`, desde a escolha da filial |
| `auth:user-session:<userId>` | `sid` ativo (uma sessão por usuário) | o mesmo |
| `auth:pre-auth:<jti>` | pre-auth token já usado | o que falta para o `exp` do token |
| `auth:probe` | teste de escrita feito no login e no select-branch | 1 s |

O Redis roda sem AOF: recriar o contêiner encerra as sessões.

| Variável | Padrão | Regra |
| --- | --- | --- |
| `REFRESH_TOKEN_TTL_SEC` | `604800` | duração da sessão, máximo 30 dias |
| `REFRESH_REUSE_GRACE_SEC` | `10` | de `0` a `60`; `0` desliga a tolerância |
| `REFRESH_COOKIE_NAME` | `suite_sync_rt` | letras, números, `_` e `-` |
| `REFRESH_COOKIE_SAMESITE` | `strict` | `strict` ou `lax` |
| `COOKIE_SECURE` | `true` | `false` só em dev sem HTTPS; proibido em `production` |

### Postman e curl

A API local é HTTP, e um cookie `Secure` não é devolvido por HTTP. Defina `COOKIE_SECURE=false` em `apps/iam-api/.env` e reinicie a API.

1. Com um usuário sem filial, `POST http://localhost:3001/auth/login` com `{ "identifier": "...", "password": "..." }`: `403`. Depois, faça a [carga manual](#filiais-carga-manual).
2. Repita o login: `200` com `preAuthToken` e `branches`, sem cookie.
3. `POST http://localhost:3001/auth/select-branch` com **Authorization → Bearer Token** = `preAuthToken` e corpo `{ "branchId": "..." }`: `200`, e o cookie `suite_sync_rt` fica guardado (botão **Cookies** do Postman). Repetir com o mesmo token dá `401`.
4. `POST http://localhost:3001/auth/refresh`, sem corpo: responde `200` e troca o cookie.
5. Para testar o reuso, copie o valor do cookie antes de um refresh, espere mais de 10 s e envie o valor antigo: `401`, e a sessão cai.
6. Entre de novo (passos 2 e 3), coloque `is_active = false` no vínculo em `iam.user_branches` e faça refresh: `401`. Depois, reative o vínculo.
7. Entre de novo e faça `POST http://localhost:3001/auth/logout`: `204`.
8. Entre de novo, rode `docker compose stop redis` e repita o refresh: `503`. Depois, `docker compose start redis`.

### Inspeção

Para ver chaves e TTLs em `http://localhost:8081`:

```powershell
# Na raiz
pnpm redis:ui         # sobe o redis-commander (e o Redis, se estiver parado)
pnpm redis:ui:stop    # para só o commander
```

O commander não tem login: deixe-o parado quando não estiver usando.

## Roles e permissões

Criadas pelo `docker/postgres/init.sh`:

| Role | Uso | Permissões |
| --- | --- | --- |
| `iam_owner` | migrations e Studio | dono do schema `iam`; pode criar schemas no banco (`CREATE` no database); sem acesso ao `public` |
| `iam_app` | runtime da API | `SELECT/INSERT/UPDATE/DELETE` nas tabelas de `iam` e `USAGE/SELECT` nas sequences, via default privileges; não cria nem apaga tabelas |

O `init.sh` só roda na primeira inicialização do volume. Mudou o `init.sh` ou alguma senha das roles? Recrie o volume (apaga os dados):

```powershell
docker compose down -v
docker compose up -d --wait
cd apps/iam-api
pnpm db:migrate
```

## Migrations (Drizzle)

Os schemas ficam em `src/modules/**/*.schema.ts`. As migrations geradas ficam em `apps/iam-api/drizzle/`.

```powershell
# Em apps/iam-api, depois de alterar um *.schema.ts
pnpm db:generate    # gera o SQL em drizzle/
pnpm db:migrate     # aplica no banco
```

- Revise o SQL gerado antes de aplicar.
- O schema `iam` é criado pelo `init.sh`. Se o drizzle-kit gerar um `CREATE SCHEMA "iam"` em uma migration, remova essa linha.
- O controle de migrations fica em `iam.__drizzle_migrations`.

## Problemas comuns

| Sintoma | Causa provável |
| --- | --- |
| `failed to connect to the docker API` | Docker Desktop não está rodando |
| `permission denied for database` no `db:migrate` | Volume criado antes do `GRANT CREATE ON DATABASE`: recrie o volume |
| `password authentication failed` | Senha do `.env` diferente da usada ao criar o volume: acerte as senhas e recrie o volume |
| Studio não mostra `iam.users` | O `db:migrate` ainda não rodou |
| `Invalid environment variables` ao subir a API | Falta variável em `apps/iam-api/.env` (veja `env.schema.ts`) |
