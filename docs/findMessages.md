# Contrato de `POST /chat/findMessages/<instância>`

Escopo: provedor Baileys (`evolution-api-2.3.8.5/src/api/integrations/channel/whatsapp/whatsapp.baileys.service.ts`,
método `fetchMessages`). As mudanças preservam o envelope de resposta e o isolamento por
`instanceId` do registro da instância.

## Corpo da requisição

```json
{
  "where": {
    "id": "<id interno da linha em Message>",
    "source": "android",
    "messageType": "conversation",
    "key": {
      "id": "<key.id do WhatsApp>",
      "fromMe": false,
      "participant": "...",
      "remoteJid": "5511...@s.whatsapp.net",
      "remoteJidAlt": "123...@lid"
    },
    "messageTimestamp": { "gte": "2026-12-14T11:00:00-03:00", "lte": "2026-12-14T14:00:00.000Z" }
  },
  "sort": "asc",
  "offset": 50,
  "page": 1
}
```

### Ordenação

- `sort` aceita `"asc"` ou `"desc"`. Ausente, o padrão é `"desc"`. Qualquer outro valor retorna
  **HTTP 400** (`Invalid sort ...`).
- A ordenação é aplicada no servidor **antes** da paginação com duas chaves:
  1. `messageTimestamp` na direção solicitada;
  2. `id` interno do registro (`Message.id`) na mesma direção.
- A segunda chave dá desempate determinístico para mensagens no mesmo segundo, sem reconstruir a
  ordem real de chegada dentro daquele segundo.

### Paginação

- `offset`: quantidade de registros por página, padrão `50`, inteiro positivo. Não é deslocamento.
- `page`: número da página, 1-based, padrão `1`, inteiro positivo.
- `offset` e `page` devem ser inteiros seguros entre `1` e `9007199254740991`
  (`Number.MAX_SAFE_INTEGER`). O deslocamento calculado `offset * (page - 1)` também precisa
  ser um inteiro seguro. Valores inválidos (`0`, negativo, fracionário, string, `null`, fora
  da faixa ou com produto não representável com segurança) retornam **HTTP 400** antes da consulta.
- Página posterior à última retorna **HTTP 200** com `records: []`, preservando `total` e `pages`.
- `limit` não é aceito: qualquer ocorrência (inclusive `0` ou `50`) retorna **HTTP 400** orientando
  o uso de `offset`. Não existe alias automático.
- A resposta mantém o formato:

```json
{
  "messages": {
    "total": 64,
    "pages": 13,
    "currentPage": 1,
    "records": []
  }
}
```

`total` é a contagem de todos os registros que satisfazem os filtros, antes da paginação;
`pages = ceil(total / offset)`.

### Filtros

- `where.id` filtra o **id interno** (`Message.id`). `where.key.id` filtra o **id do WhatsApp**
  (`key.id`). Os dois campos são distintos e não se substituem.
- `where.key.fromMe`: quando informado, é aplicado tanto para `true` quanto para `false`. Valores
  não booleanos retornam 400.
- `where.key.remoteJid` filtra `key.remoteJid`; `where.key.remoteJidAlt` filtra `key.remoteJidAlt`.
  Quando ambos são informados, a consulta usa `OR` entre esses dois predicados. Quando só um é
  informado, apenas ele é aplicado; nenhum filtro vazio é inserido no `OR`. A implementação
  anterior também restringiu os JIDs nos ensaios com a imagem publicada e PostgreSQL; a construção
  atual explicita os predicados sem depender do tratamento de objetos vazios pelo Prisma.
- `where.key.participant` filtra `key.participant`.
- `where.source` e `where.messageType` filtram as colunas homônimas. `where.source` aceita
  `ios`, `android`, `web`, `unknown` ou `desktop`; valores inválidos retornam **HTTP 400**.
- `where.messageTimestamp` aceita `gte` isolado, `lte` isolado ou ambos, com limites **inclusivos**.
  - Formato: string ISO-8601 de data-hora com fuso explícito (`Z` ou `±HH:MM`), por exemplo
    `2026-12-14T14:00:00.000Z` ou `2026-12-14T11:00:00-03:00`. O fuso é interpretado como o
    deslocamento informado; o valor é convertido para epoch UTC em segundos, com truncamento para
    baixo da parte fracionária (`Math.floor(ms / 1000)`), que é a unidade de `messageTimestamp`.
  - Sem fuso explícito, data inválida (ex.: `2026-02-30`), tipo incorreto, campo desconhecido ou
    intervalo com `gte > lte` retornam **HTTP 400**.
  - Cada limite convertido para segundos deve caber em um inteiro de 32 bits com sinal:
    de `-2147483648` a `2147483647`. Isso corresponde aos segundos UTC de
    `1901-12-13T20:45:52Z` a `2038-01-19T03:14:07Z`, incluindo a parte fracionária do último
    segundo após o truncamento documentado. A faixa reflete a coluna existente, sem migração.
    Datas fora dela, como `2040-01-01T00:00:00Z`, retornam **HTTP 400** antes de chegar ao Prisma.
- A contagem e a seleção usam exatamente o mesmo `where`, sempre com `instanceId` da instância da
  rota, o que preserva o isolamento entre instâncias.

## Semântica das consultas

As duas consultas abaixo são diferentes e o servidor não tenta normalizá-las:

- `sort="asc", offset=5, page=1` → cinco mensagens mais antigas.
- `sort="desc", offset=5, page=1` → cinco mensagens mais recentes; quem precisa de ordem
  cronológica deve inverter a lista no consumidor.

A paginação continua baseada em `page`/`offset`. **Novas inserções entre consultas podem deslocar
as páginas**, mesmo com o desempate determinístico; a ordenação corrigida não é uma leitura
histórica congelada nem um cursor.

## Impactos de compatibilidade

| Mudança | Comportamento anterior | Comportamento novo |
|---|---|---|
| `sort` | Aceito e ignorado; `"banana"` passava com 200 | Aplicado no `orderBy`; inválido retorna 400 |
| Desempate | `orderBy` só por `messageTimestamp DESC` | `messageTimestamp` + `id` interno na mesma direção |
| `limit` | Ignorado silenciosamente | Retorna 400 orientando `offset` |
| `offset`/`page` inválidos | `0`/ausente caía no padrão; valores não inteiros podiam passar | Inteiros seguros positivos e produto de paginação seguro; senão 400 |
| `fromMe=false` | Filtro omitido por truthiness (retornava ambos) | Filtra somente mensagens recebidas |
| `messageTimestamp` com um limite | Ignorado a menos que `gte` e `lte` estivessem presentes | `gte` ou `lte` isolado passa a filtrar |
| Data/hora | Interpretação dependia do fuso do host; data inválida/invertida podia devolver 0 | Exige ISO-8601 com fuso e segundos na faixa INT4; inválida/invertida/fora da faixa retorna 400 |
| `remoteJid` ou `remoteJidAlt` isolado | `OR` incluía objetos vazios; ensaios na imagem publicada restringiram corretamente o JID | Predicados explícitos apenas para os JIDs informados |
| `where.source` inválido | Falha do Prisma com 500 | Validação do enum com 400 |
| Envelope da resposta | `messages.{total,pages,currentPage,records}` | Inalterado |

## Testes

Os testes controlados ficam em `evolution-api-2.3.8.5/tests/findMessages.test.ts`. Sem a variável
`FIND_MESSAGES_TEST_DB_URL` eles rodam os testes de contrato/plano e pulam os de banco. Com um
Postgres descartável apontado por `FIND_MESSAGES_TEST_DB_URL` (os testes apagam registros de
`MessageUpdate`, `Message` e `Instance` nesse banco):

```bash
cd evolution-api-2.3.8.5
DATABASE_PROVIDER=postgresql \
DATABASE_CONNECTION_URI="$FIND_MESSAGES_TEST_DB_URL" \
npx prisma db push --schema ./prisma/postgresql-schema.prisma --skip-generate
FIND_MESSAGES_TEST_DB_URL="$FIND_MESSAGES_TEST_DB_URL" \
AUTHENTICATION_API_KEY="test-api-key" \
npx tsx --test tests/findMessages.test.ts
```

O arquivo de testes desativa Redis e usa cache local antes de importar o serviço, de forma que
o `.env` da imagem não inicie reconexões a um Redis externo e não impeça o encerramento da suíte.

Os testes cobrem ordenação asc/desc com timestamps iguais, fronteira de página com empate,
repetição estável, varredura completa sem duplicação/omissão, `fromMe` true/false, intervalos
temporais abertos/fechados e com fuso, IDs interno x WhatsApp, `remoteJid`/`remoteJidAlt`, outras
conversas e outra instância, contagem/paginação após filtros, parâmetros inválidos com 400 no
serviço e pela rota HTTP real (`ChatRouter` + guards + schema + service). Também cobrem os limites
de paginação segura, produto de deslocamento, extremos INT4 com fuso e frações, datas fora da
faixa e o enum de `source`, incluindo os casos que antes chegavam ao Prisma com erro 500.

## Limitações conhecidas

- `ChannelStartupService.fetchMessages` (`src/api/services/channel.service.ts`), usado pelos
  provedores que não sobrescrevem o método, mantém o contrato antigo; esta correção cobre o
  provedor Baileys.
- `messageTimestamp` tem precisão de segundos; o desempate por `id` é determinístico, mas não
  representa a sequência real dentro do mesmo segundo.
- Inserções entre páginas podem deslocar a paginação; não há snapshot nem cursor temporal.
- Não houve alteração de schema, migração de banco, publicação de imagem, tag ou deploy.
