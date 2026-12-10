#!/usr/bin/env bash
# Sobe um Supabase local descartável (Postgres 17 + Storage + gateway) para `npm test` e `npm run test:e2e`.
# Gera senha do Postgres, segredo JWT e chaves na hora; nunca imprime valores. No GitHub Actions registra máscaras.
#
# Entrada (ambiente):
#   HHCI_PROJECT       nome do projeto compose (padrão hhci; nunca hhqa*)
#   HHCI_PG_PORT       porta local do Postgres (padrão 54422)
#   HHCI_STORAGE_PORT  porta local do gateway do Storage (padrão 54421)
#   HHCI_ENV_FILE      arquivo de saída 0600, fora do repositório (padrão $RUNNER_TEMP ou /tmp: hhci-<projeto>.env)
#   HHCI_WAIT_TIMEOUT  segundos para os serviços ficarem saudáveis (padrão 240)
# Saída: HHCI_ENV_FILE com HHTEST_PG_PASSWORD, HHTEST_SUPABASE_SECRET_KEY, HHTEST_PG_HOST, HHTEST_PG_PORT,
#   HHTEST_SUPABASE_URL (linhas CHAVE=valor, prontas para `>> "$GITHUB_ENV"` ou `set -a; . arquivo; set +a`).
# Em falha: mostra estado e logs com segredos redigidos e derruba o projeto (down.sh). Rode down.sh ao final sempre.
set -Eeuo pipefail
umask 077

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO="$(cd "$HERE/.." && pwd)"
PROJECT="${HHCI_PROJECT:-hhci}"
PG_PORT="${HHCI_PG_PORT:-54422}"
STORAGE_PORT="${HHCI_STORAGE_PORT:-54421}"
WAIT_TIMEOUT="${HHCI_WAIT_TIMEOUT:-240}"
ENV_FILE="${HHCI_ENV_FILE:-${RUNNER_TEMP:-${TMPDIR:-/tmp}}/hhci-$PROJECT.env}"

say() { printf 'supabase-ci: %s\n' "$*"; }
fail() { printf 'supabase-ci: ERRO: %s\n' "$*" >&2; exit 1; }

[[ "$PROJECT" =~ ^[a-z0-9][a-z0-9_-]{0,39}$ ]] || fail "HHCI_PROJECT inválido (use a-z, 0-9, _ e -)"
[[ "$PROJECT" == hhqa* ]] && fail "HHCI_PROJECT não pode começar com hhqa (ambiente de QA em uso)"
for port in "$PG_PORT" "$STORAGE_PORT"; do
  if ! [[ "$port" =~ ^[0-9]+$ ]] || (( port < 1024 || port > 65535 )); then fail "porta inválida: $port"; fi
  if (exec 3<>"/dev/tcp/127.0.0.1/$port") 2>/dev/null; then fail "porta $port já está em uso; escolha outra"; fi
done
[[ "$PG_PORT" != "$STORAGE_PORT" ]] || fail "HHCI_PG_PORT e HHCI_STORAGE_PORT precisam ser diferentes"
[[ "$WAIT_TIMEOUT" =~ ^[0-9]+$ ]] || fail "HHCI_WAIT_TIMEOUT inválido"
command -v docker >/dev/null || fail "docker não encontrado"
command -v node >/dev/null || fail "node não encontrado"
command -v curl >/dev/null || fail "curl não encontrado"

ENV_DIR="$(cd "$(dirname "$ENV_FILE")" 2>/dev/null && pwd)" || fail "pasta de HHCI_ENV_FILE não existe"
ENV_FILE="$ENV_DIR/$(basename "$ENV_FILE")"
case "$ENV_FILE/" in "$REPO"/*) fail "HHCI_ENV_FILE precisa ficar fora do repositório";; esac

# Projeto novo sempre: um volume antigo guardaria a senha de outra execução (roles.sql só roda na criação).
if [[ -n "$(docker ps -aq --filter "label=com.docker.compose.project=$PROJECT")" \
   || -n "$(docker volume ls -q --filter "label=com.docker.compose.project=$PROJECT")" ]]; then
  fail "o projeto $PROJECT já tem contêineres ou volumes; rode down.sh antes"
fi

WORK="$(mktemp -d "${RUNNER_TEMP:-${TMPDIR:-/tmp}}/hhci-compose.XXXXXX")"
COMPOSE_ENV="$WORK/compose.env"
cleanup_work() { rm -rf "$WORK"; }
trap cleanup_work EXIT

# Credenciais: só em arquivos 0600. Na tela, no máximo as máscaras do GitHub (que ele não exibe).
HHCI_COMPOSE_ENV="$COMPOSE_ENV" HHCI_OUT="$ENV_FILE" HHCI_PG_PORT="$PG_PORT" HHCI_STORAGE_PORT="$STORAGE_PORT" node -e '
const {createHmac, randomBytes} = require("node:crypto");
const fs = require("node:fs");
const b64 = v => Buffer.from(v).toString("base64url");
const now = Math.floor(Date.now() / 1000);
const jwt = (secret, role) => {
  const body = b64(JSON.stringify({alg: "HS256", typ: "JWT"})) + "." +
    b64(JSON.stringify({iss: "handmade-ci", role, iat: now, exp: now + 6 * 3600}));
  return body + "." + createHmac("sha256", secret).update(body).digest("base64url");
};
const password = randomBytes(24).toString("hex");
const jwtSecret = randomBytes(32).toString("hex");
const anon = jwt(jwtSecret, "anon");
const service = jwt(jwtSecret, "service_role");
if (process.env.GITHUB_ACTIONS === "true") for (const v of [password, jwtSecret, anon, service]) console.log("::add-mask::" + v);
const write = (file, pairs) => fs.writeFileSync(file, pairs.map(([k, v]) => k + "=" + v).join("\n") + "\n", {mode: 0o600});
write(process.env.HHCI_COMPOSE_ENV, [["POSTGRES_PASSWORD", password], ["JWT_SECRET", jwtSecret], ["ANON_KEY", anon],
  ["SERVICE_ROLE_KEY", service], ["HHCI_PG_PORT", process.env.HHCI_PG_PORT], ["HHCI_STORAGE_PORT", process.env.HHCI_STORAGE_PORT]]);
write(process.env.HHCI_OUT, [["HHTEST_PG_PASSWORD", password], ["HHTEST_SUPABASE_SECRET_KEY", service],
  ["HHTEST_PG_HOST", "127.0.0.1"], ["HHTEST_PG_PORT", process.env.HHCI_PG_PORT],
  ["HHTEST_SUPABASE_URL", "http://127.0.0.1:" + process.env.HHCI_STORAGE_PORT]]);
'
chmod 600 "$ENV_FILE"

compose() { docker compose --project-name "$PROJECT" --project-directory "$HERE" -f "$HERE/docker-compose.yml" --env-file "$COMPOSE_ENV" "$@"; }

redact() {  # troca qualquer valor gerado e qualquer JWT por <redigido> antes de mostrar logs
  HHCI_COMPOSE_ENV="$COMPOSE_ENV" node -e '
const fs = require("node:fs");
const values = fs.readFileSync(process.env.HHCI_COMPOSE_ENV, "utf8").split("\n").map(l => l.slice(l.indexOf("=") + 1)).filter(v => v.length >= 16);
let text = fs.readFileSync(0, "utf8");
for (const v of values) text = text.split(v).join("<redigido>");
process.stdout.write(text.replace(/eyJ[\w-]+\.[\w-]+\.[\w-]+/g, "<jwt-redigido>").replace(/(PASSWORD\s+)\x27[^\x27]*\x27/gi, "$1<redigido>"));'
}

on_error() {
  trap - ERR
  say "falhou; estado e últimos logs (segredos redigidos):" >&2
  compose ps -a 2>&1 | redact >&2 || true
  compose logs --no-color --tail 80 2>&1 | redact >&2 || true
  say "derrubando o projeto $PROJECT" >&2
  HHCI_PROJECT="$PROJECT" HHCI_ENV_FILE="$ENV_FILE" "$HERE/down.sh" >&2 || true
}
trap on_error ERR

start=$SECONDS
say "projeto $PROJECT, Postgres 127.0.0.1:$PG_PORT, gateway 127.0.0.1:$STORAGE_PORT"
for attempt in 1 2 3; do
  if compose pull --quiet; then break; fi
  (( attempt < 3 )) || { say "não consegui baixar as imagens de public.ecr.aws" >&2; false; }
  say "download das imagens falhou (tentativa $attempt); nova tentativa em $((attempt * 15))s" >&2
  sleep $((attempt * 15))
done
say "imagens prontas em $((SECONDS - start))s"

compose up --detach --wait --wait-timeout "$WAIT_TIMEOUT" --quiet-pull
say "contêineres saudáveis em $((SECONDS - start))s"

url="http://127.0.0.1:$STORAGE_PORT/storage/v1/status"
for _ in $(seq 1 60); do
  if curl --silent --fail --max-time 3 --output /dev/null "$url"; then break; fi
  sleep 1
done
curl --silent --fail --max-time 3 --output /dev/null "$url" || { say "gateway não respondeu em $url" >&2; false; }

checks="$(compose exec -T db psql -U supabase_admin -h localhost -d postgres -XAtc \
  "select current_setting('server_version_num'), current_setting('password_encryption'),
          (select count(*) from pg_namespace where nspname = 'storage'),
          (select count(*) from storage.buckets)" 2>&1 | redact || true)"
IFS='|' read -r version encryption storage_schema buckets <<<"$checks"
[[ "$version" == 17* && "$encryption" == scram-sha-256 && "$storage_schema" == 1 && "$buckets" == 0 ]] \
  || { say "verificação do banco falhou: $checks" >&2; false; }

say "pronto em $((SECONDS - start))s (Postgres $version, scram-sha-256, Storage vazio)"
say "credenciais em $ENV_FILE (0600); derrube com: HHCI_PROJECT=$PROJECT HHCI_ENV_FILE=$ENV_FILE $HERE/down.sh"
