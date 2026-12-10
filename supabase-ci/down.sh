#!/usr/bin/env bash
# Derruba o Supabase descartável do CI: contêineres, rede e volumes do projeto, e apaga o arquivo de credenciais.
# Idempotente (pode rodar sem nada de pé), para `if: always()`. Nunca mexe em projetos hhqa*.
# Entrada: HHCI_PROJECT (padrão hhci) e HHCI_ENV_FILE (o mesmo de up.sh; padrão igual ao de up.sh).
set -Euo pipefail
umask 077

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT="${HHCI_PROJECT:-hhci}"
ENV_FILE="${HHCI_ENV_FILE:-${RUNNER_TEMP:-${TMPDIR:-/tmp}}/hhci-$PROJECT.env}"

say() { printf 'supabase-ci: %s\n' "$*"; }
[[ "$PROJECT" =~ ^[a-z0-9][a-z0-9_-]{0,39}$ ]] || { say "HHCI_PROJECT inválido" >&2; exit 1; }
[[ "$PROJECT" == hhqa* ]] && { say "recusado: projeto hhqa* é o ambiente de QA" >&2; exit 1; }

# O compose exige as variáveis para ler o arquivo; no down elas não são usadas, então vão valores fictícios.
WORK="$(mktemp -d "${RUNNER_TEMP:-${TMPDIR:-/tmp}}/hhci-down.XXXXXX")"
trap 'rm -rf "$WORK"' EXIT
printf '%s\n' POSTGRES_PASSWORD=down JWT_SECRET=down ANON_KEY=down SERVICE_ROLE_KEY=down HHCI_PG_PORT=1 HHCI_STORAGE_PORT=2 > "$WORK/compose.env"

status=0
docker compose --project-name "$PROJECT" --project-directory "$HERE" -f "$HERE/docker-compose.yml" \
  --env-file "$WORK/compose.env" down --volumes --remove-orphans --timeout 10 || status=$?
rm -f "$ENV_FILE"

left_containers="$(docker ps -aq --filter "label=com.docker.compose.project=$PROJECT" | wc -l)"
left_volumes="$(docker volume ls -q --filter "label=com.docker.compose.project=$PROJECT" | wc -l)"
left_networks="$(docker network ls -q --filter "label=com.docker.compose.project=$PROJECT" | wc -l)"
if (( status != 0 || left_containers + left_volumes + left_networks > 0 )); then
  say "sobrou algo do projeto $PROJECT: $left_containers contêiner(es), $left_volumes volume(s), $left_networks rede(s)" >&2
  exit 1
fi
say "projeto $PROJECT removido (0 contêineres, 0 volumes, 0 redes; credenciais apagadas)"
