# Evolution API 2.3.8.5 — fork com correções de status e busca

Fork da [Evolution API](https://github.com/EvolutionAPI/evolution-api) **2.3.8** com cinco
correções no envio de **status/story** (`POST /message/sendStatus/<instância>`) e o backport de
mensagens interativas (botões, listas, PIX e carrossel). A versão 2.3.8.5 acrescenta o contrato
corrigido de busca, filtros, ordenação e paginação de `chat/findMessages`.

Este fork tem três camadas, separadas de propósito:

1. **Correções de `sendStatus`** (5 itens) e o **backport de mensagens interativas**
   (botões, listas, PIX e carrossel) — o diff único e aplicável sobre a 2.3.8 oficial está em
   [`patches/status-e-carrossel.diff`](patches/status-e-carrossel.diff).
2. **Hardening local** (chave de API obrigatória) — [`patches/hardening-autenticacao.diff`](patches/hardening-autenticacao.diff).
   É uma mudança de comportamento que **não** vai no PR ao upstream.
3. **Empacotamento** (Dockerfile, compose, CI, manager) — específico deste fork.

O patch de código foi verificado com `git apply --check` sobre a tag **2.3.8** limpa do
`evolution-foundation/evolution-api`.

## Estrutura

```
evolution-api-2.3.8.5/   fonte completo + Dockerfile (contexto do build)
  manager/dist/          painel web (build do upstream, servido em /manager)
patches/                 diff único de código + patch de hardening
.github/workflows/       build (main) e release (tag) no GHCR
```

O fonte da versão anterior permanece no histórico e na
[tag `v2.3.8.4`](https://github.com/apenasumze/evolution-api-2.3.8.x-mod/tree/v2.3.8.4/evolution-api-2.3.8.4).

A imagem **não é versionada no Git** (1,87 GB; o GitHub bloqueia arquivo >100 MB). Ela é publicada
no **GHCR** e o Release anexa um `tar.gz` de ~380 MB com a imagem para `docker load`.

## O que este fork corrige

Todas em `sendStatus`:

| # | Correção | Sintoma na base |
|---|----------|-----------------|
| 1 | Áudio de status convertido para **OGG/Opus** (`-c:a libopus`, 48 kHz, mono) | convertia para MP4/AAC e o WhatsApp não renderizava o status de voz |
| 2 | `statusJidList` normaliza número nu para `@s.whatsapp.net` | número nu pendura ~60 s no handler e não entrega |
| 3 | `allContacts` exclui grupos (`@g.us`) e prefere PN | lista mista PN+LID é rejeitada pelo WhatsApp com ack 479 |
| 4 | Imagem de status aceita **base64** além de URL | `400 ENAMETOOLONG` ao mandar base64 |
| 5 | Vídeo de status aceita **base64** além de URL | idem |

Detalhes de implementação e a ordem de build/validação estão em
[`patches/status-e-carrossel.diff`](patches/status-e-carrossel.diff).

## Contrato de `chat/findMessages`

O contrato completo de busca, filtros, ordenação e paginação está em
[`docs/findMessages.md`](docs/findMessages.md). Resumo das mudanças desta camada:

- `sort` (`asc`/`desc`, padrão `desc`) é aplicado de forma real antes da paginação, com
  desempate determinístico por `(messageTimestamp, id)` na mesma direção; valor inválido retorna 400.
- `offset` é o tamanho da página (padrão 50) e `page` é 1-based (padrão 1), ambos inteiros positivos;
  página além da última retorna `records: []` com 200. `limit` é rejeitado com 400 orientando `offset`.
- `where.key.fromMe=false` agora filtra de verdade; `messageTimestamp` aceita `gte` isolado, `lte`
  isolado ou ambos, em ISO-8601 com fuso explícito, inclusivos, com 400 para data inválida ou
  intervalo invertido.
- Filtros de `remoteJid`/`remoteJidAlt` usam apenas os predicados informados, sem objetos vazios no `OR`.
- Paginação fora da faixa de inteiros seguros, deslocamento não representável, datas fora da faixa
  INT4 e `source` inválido retornam 400 antes da consulta ao banco.
- O envelope `messages.{total,pages,currentPage,records}` não mudou. Impactos de compatibilidade e
  a ressalva de paginação (inserções novas podem deslocar páginas) estão documentados no contrato.

## Build

O `Dockerfile` roda `npm ci`, `prisma generate` e `tsup` dentro do container — não precisa de Node
no host.

Na instalação, URLs SSH do GitHub são convertidas para HTTPS no estágio de build, permitindo
obter o `libsignal` fixado no lockfile sem chave SSH. A opção npm
[`allow-git=all`](https://docs.npmjs.com/cli/using-npm/config/#allow-git) fica restrita ao comando
`npm ci`; o lockfile permanece inalterado.

```bash
cd evolution-api-2.3.8.5
docker build -t evolution-api:2.3.8.5 .
```

O build consome ~4 GB de RAM. Em host pequeno, limite:

```bash
docker build --memory=4g --memory-swap=4g --cpu-quota=250000 \
  -t evolution-api:2.3.8.5 .
```

## Imagem no GHCR

O workflow `.github/workflows/imagem.yml` publica em
`ghcr.io/apenasumze/evolution-api-2.3.8.x-mod`:

As tags numéricas ficam disponíveis após a execução do workflow de release. Uma imagem
construída na VPS pode existir apenas no Docker local até essa publicação.

```bash
docker pull ghcr.io/apenasumze/evolution-api-2.3.8.x-mod:2.3.8.5
# ou pela tag do commit:
docker pull ghcr.io/apenasumze/evolution-api-2.3.8.x-mod:sha-<commit>
```

O build da `main` publica `main` e `sha-<commit>`; a tag de versão (`2.3.8.5`, `v2.3.8.5`) só é
escrita pelo workflow de release, para não mudar debaixo de quem já consome.

## Release

Tag `vX.Y.Z.W` dispara `.github/workflows/release.yml`:

1. resolve o contexto `evolution-api-<versão>` a partir da tag e valida o `package.json`
   correspondente (falha se não bater), preservando a possibilidade de reexecutar releases anteriores;
2. builda e publica a imagem no GHCR (`X.Y.Z.W` e `vX.Y.Z.W`);
3. cria o GitHub Release com `evolution-api-X.Y.Z.W-image.tar.gz` e o `.sha256`.

```bash
git tag -a v2.3.8.5 -m "Evolution API 2.3.8.5"
git push origin v2.3.8.5
```

O build da `main` continua no `imagem.yml`; o `release.yml` cuida só de tags. Para reexecutar um
release existente sem criar tag nova, use `workflow_dispatch` com a tag e `dry_run=false`. Para
alinhar uma tag já publicada ao mesmo manifest de outra (sem rebuild), use o `retag.yml` com
`origem` e `destino` — ele usa `docker buildx imagetools create`.

## PR para o upstream

O diff de código é independente do fork. Para abrir um PR em
`evolution-foundation/evolution-api`:

```bash
git clone https://github.com/EvolutionAPI/evolution-api.git
cd evolution-api
git checkout 2.3.8
git apply --check /caminho/patches/status-e-carrossel.diff   # tem de passar sem saída
git apply /caminho/patches/status-e-carrossel.diff
git checkout -b feat/status-e-carrossel
```

O patch cobre seis arquivos (controller, DTO, router, schema, service e o helper de mensagens
interativas) e **não** inclui o hardening da chave, o bump de versão nem o compose — esses ficam
só neste fork. O teste fica em `tests/interactive.test.ts` e roda com `npx tsx tests/interactive.test.ts`.

## Deploy

```bash
docker service update --detach --image <imagem>:2.3.8.5 \
  --update-order stop-first --update-monitor 60s <serviço>
```

Se o serviço for gerenciado por um painel, atualize também a fonte da imagem no painel — senão o
próximo deploy pela UI reverte para a tag antiga.

## Variáveis de ambiente

```env
SERVER_URL=https://evolution.exemplo.com
AUTHENTICATION_API_KEY=<chave-forte>          # OBRIGATÓRIA, sem default
DATABASE_PROVIDER=postgresql
DATABASE_CONNECTION_URI=postgresql://usuario:senha@db:5432/evolution?schema=public
CACHE_REDIS_ENABLED=true
CACHE_REDIS_URI=redis://redis:6379
LANGUAGE=pt-BR
```

`AUTHENTICATION_API_KEY` está **vazia de propósito** no `.env.example` e o fallback silencioso do
upstream (uma chave fixa em `src/config/env.config.ts`) foi removido: sem a variável o serviço
**não sobe**, em vez de subir com uma chave conhecida. Não existe chave default nesta imagem.

O `.env.example` da base lista todas as variáveis disponíveis.

## Hardening em relação ao upstream

- `AUTHENTICATION_API_KEY` obrigatória, sem fallback (falha no boot).
- `.env.example` e `env.example` sem chave preenchida.
- `docker-compose.yaml` sem rede externa de painel — só a `evolution-net`.
- `Docker/swarm/evolution_api_v2.yaml` com domínio de exemplo, não de produção.

## Limitações conhecidas

- **Apagar status por API não funciona** nesta base: `DELETE /chat/deleteMessageForEveryone` com
  `remoteJid: status@broadcast` responde 201 e o status continua visível. Só pelo aparelho.
- **Status público só aparece** para quem tem o número que publica salvo na agenda — comportamento
  do WhatsApp, não da API.
- `sendTemplate` responde 500 em conexão Baileys (recurso da Cloud API).
- Botão `copy` exige `thumbnailUrl` (header de imagem).
- Status de texto exige `backgroundColor` **e** `font`, embora nenhum dos dois esteja no `required`
  do schema — a validação é no service.

## Licença e créditos

Base: [Evolution API](https://github.com/EvolutionAPI/evolution-api), Apache License 2.0 — ver
[`evolution-api-2.3.8.5/LICENSE`](evolution-api-2.3.8.5/LICENSE) e
[`NOTICE`](evolution-api-2.3.8.5/NOTICE). Os patches em `patches/` são modificações deste fork,
distribuídas sob a mesma licença.
