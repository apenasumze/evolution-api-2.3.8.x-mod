# Evolution API 2.3.8.4 — fork com correções de status

Fork da [Evolution API](https://github.com/EvolutionAPI/evolution-api) **2.3.8** com cinco
correções no envio de **status/story** (`POST /message/sendStatus/<instância>`) e o backport de
mensagens interativas (botões, listas, PIX e carrossel).

Nada fora de `sendStatus` foi alterado. Os diffs completos estão em [`patches/`](patches/).

## Estrutura

```
evolution-api-2.3.8.4/   fonte completo + Dockerfile (contexto do build)
patches/                 diffs aplicados sobre a base 2.3.8
.github/workflows/       build e publicação da imagem no GHCR
```

A imagem **não é versionada no Git** — 381 MB, acima do limite de 100 MB por arquivo do GitHub.
Ela é publicada no **GHCR** pelo workflow a cada push na `main` ou tag `v*`, e também pode ser
distribuída como asset de Release.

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
[`patches/patch-status-imagem-20261211.diff`](patches/patch-status-imagem-20261211.diff) e no
`README.md` da distribuição.

## Build

O `Dockerfile` roda `npm ci`, `prisma generate` e `tsup` dentro do container — não precisa de Node
no host.

```bash
cd evolution-api-2.3.8.4
docker build -t evolution-api:2.3.8.4 .
```

O build consome ~4 GB de RAM. Em host pequeno, limite:

```bash
docker build --memory=4g --memory-swap=4g --cpu-quota=250000 \
  -t evolution-api:2.3.8.4 .
```

## Imagem publicada (GHCR)

O workflow `.github/workflows/imagem.yml` publica em
`ghcr.io/apenasumze/evolution-api-2.3.8.x-mod`:

```bash
docker pull ghcr.io/apenasumze/evolution-api-2.3.8.x-mod:2.3.8.4
# ou pela tag do commit:
docker pull ghcr.io/apenasumze/evolution-api-2.3.8.x-mod:sha-<commit>
```

Tags geradas: branch, tag Git, `sha-<commit>` e a versão do `package.json`.

## Release

Tag `vX.Y.Z.W` dispara `.github/workflows/release.yml`:

1. valida que a tag bate com `evolution-api-2.3.8.4/package.json` (falha se não bater);
2. builda e publica a imagem no GHCR (`X.Y.Z.W`, `vX.Y.Z.W`, `sha-<commit>`);
3. cria o GitHub Release com `evolution-api-X.Y.Z.W-image.tar.gz` e o `.sha256`.

```bash
git tag -a v2.3.8.4 -m "Evolution API 2.3.8.4"
git push origin v2.3.8.4
```

O build da `main` continua no `imagem.yml`; o `release.yml` cuida só de tags. Para reexecutar um
release existente sem criar tag nova, use `workflow_dispatch` com a tag e `dry_run=false`.

## Deploy

```bash
docker service update --detach --image <imagem>:2.3.8.4 \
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
[`evolution-api-2.3.8.4/LICENSE`](evolution-api-2.3.8.4/LICENSE) e
[`NOTICE`](evolution-api-2.3.8.4/NOTICE). Os patches em `patches/` são modificações deste fork,
distribuídas sob a mesma licença.
