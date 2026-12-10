# supabase-ci

Supabase local e descartável para `npm test` e `npm run test:e2e`: Postgres 17.12, Storage v1.103.0 e gateway kong 2.8.1,
imagens de `public.ecr.aws`. Nenhuma credencial no Git: `up.sh` gera tudo na hora.

## Uso

```bash
export HHCI_PROJECT=hhci HHCI_PG_PORT=54422 HHCI_STORAGE_PORT=54421 HHCI_ENV_FILE="${RUNNER_TEMP:-/tmp}/hhci.env"
supabase-ci/up.sh                       # sobe, espera a saúde e grava HHCI_ENV_FILE (0600)
set -a; . "$HHCI_ENV_FILE"; set +a      # ou, no GitHub: cat "$HHCI_ENV_FILE" >> "$GITHUB_ENV"
npm test && npm run test:e2e
supabase-ci/down.sh                     # sempre (if: always()): remove contêineres, rede, volumes e o arquivo
```

| Variável | Padrão | Uso |
|---|---|---|
| `HHCI_PROJECT` | `hhci` | projeto compose; nomes de contêiner, rede e volume derivam dele. nomes de projeto reservados são recusados (veja `up.sh`) |
| `HHCI_PG_PORT` | `54422` | porta do Postgres em 127.0.0.1 |
| `HHCI_STORAGE_PORT` | `54421` | porta do gateway do Storage em 127.0.0.1 |
| `HHCI_ENV_FILE` | `$RUNNER_TEMP/hhci-<projeto>.env` | saída 0600, fora do repositório |
| `HHCI_WAIT_TIMEOUT` | `240` | segundos para os serviços ficarem saudáveis |

Saída em `HHCI_ENV_FILE`: `HHTEST_PG_PASSWORD`, `HHTEST_SUPABASE_SECRET_KEY`, `HHTEST_PG_HOST`, `HHTEST_PG_PORT`,
`HHTEST_SUPABASE_URL`. O testkit cria o papel `hhtest_runner`, os bancos `hhtest_*` e os buckets `hhtest_*`.

## Regras

- Valores nunca vão para a tela. No GitHub Actions, `up.sh` registra `::add-mask::` para cada valor gerado.
- Na falha, `up.sh` mostra estado e logs com os valores trocados por `<redigido>` e derruba o projeto.
- O log do contêiner do banco tem a senha em texto (init da imagem e `roles.sql`): não imprima esse log cru.
- `up.sh` recusa porta ocupada, projeto que já tem contêiner ou volume, e arquivo de saída dentro do repositório.
- Fora do CI, troque `HHCI_PROJECT` e as portas se houver outro Supabase local ou algo já usando 54421 e 54422.
