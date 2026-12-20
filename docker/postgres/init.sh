#!/bin/sh
# Executado apenas na primeira inicialização do volume (docker-entrypoint-initdb.d).
set -eu

: "${IAM_OWNER_PASSWORD:?IAM_OWNER_PASSWORD não definida}"
: "${IAM_APP_PASSWORD:?IAM_APP_PASSWORD não definida}"

psql -v ON_ERROR_STOP=1 \
  -v iam_owner_password="$IAM_OWNER_PASSWORD" \
  -v iam_app_password="$IAM_APP_PASSWORD" \
  -v db_name="$POSTGRES_DB" \
  --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" <<'EOSQL'
CREATE ROLE iam_owner WITH LOGIN PASSWORD :'iam_owner_password'
  NOSUPERUSER NOCREATEDB NOCREATEROLE;

-- drizzle-kit migrate executa CREATE SCHEMA IF NOT EXISTS, que exige CREATE no banco.
GRANT CREATE ON DATABASE :"db_name" TO iam_owner;

CREATE SCHEMA iam AUTHORIZATION iam_owner;

CREATE ROLE iam_app WITH LOGIN PASSWORD :'iam_app_password'
  NOSUPERUSER NOCREATEDB NOCREATEROLE;

GRANT USAGE ON SCHEMA iam TO iam_app;

ALTER DEFAULT PRIVILEGES FOR ROLE iam_owner IN SCHEMA iam
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO iam_app;

ALTER DEFAULT PRIVILEGES FOR ROLE iam_owner IN SCHEMA iam
  GRANT USAGE, SELECT ON SEQUENCES TO iam_app;
EOSQL
