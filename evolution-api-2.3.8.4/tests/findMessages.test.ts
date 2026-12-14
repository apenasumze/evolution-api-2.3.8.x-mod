declare const require: any;

const hasDb = !!process.env.FIND_MESSAGES_TEST_DB_URL;

// These tests use a disposable database and an in-process HTTP server, never Redis.
process.env.CACHE_REDIS_ENABLED = 'false';
process.env.CACHE_LOCAL_ENABLED = 'true';

if (!process.env.AUTHENTICATION_API_KEY) {
  process.env.AUTHENTICATION_API_KEY = 'test-api-key';
}
if (hasDb) {
  process.env.DATABASE_CONNECTION_URI = process.env.FIND_MESSAGES_TEST_DB_URL;
}

// Load after setting the environment used by ConfigService at import time.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { PrismaClient } = require('@prisma/client');

const { buildFindMessagesPlan } = require('../src/api/integrations/channel/whatsapp/helpers/findMessages.helper');
const { BaileysStartupService } = require('../src/api/integrations/channel/whatsapp/whatsapp.baileys.service');
const { waMonitor } = require('../src/api/server.module');
const { ChatRouter } = require('../src/api/routes/chat.router');
const { instanceExistsGuard, instanceLoggedGuard } = require('../src/api/guards/instance.guard');
const { authGuard } = require('../src/api/guards/auth.guard');

const INST_A = 'inst-a-test';
const INST_B = 'inst-b-test';
const PN_X = '5511968809060@s.whatsapp.net';
const LID_X = '100000000000001@lid';
const PN_Y = '5511911112222@s.whatsapp.net';
const LID_Y = '200000000000002@lid';

const T = Math.floor(Date.parse('2026-12-14T14:00:00.000Z') / 1000);

const rows: any[] = [
  // Instance A — conversation X (7 rows, 4 of them share timestamp T)
  {
    id: 'msg-x-01',
    instanceId: INST_A,
    key: { id: 'wa-x-01', remoteJid: PN_X, fromMe: false },
    pushName: 'Alice',
    messageType: 'conversation',
    message: { conversation: 'x01' },
    messageTimestamp: T,
    source: 'android',
    contextInfo: null,
  },
  {
    id: 'msg-x-02',
    instanceId: INST_A,
    key: { id: 'wa-x-02', remoteJid: PN_X, fromMe: false },
    pushName: 'Alice',
    messageType: 'conversation',
    message: { conversation: 'x02' },
    messageTimestamp: T,
    source: 'android',
    contextInfo: null,
  },
  {
    id: 'msg-x-03',
    instanceId: INST_A,
    key: { id: 'wa-x-03', remoteJid: PN_X, fromMe: false, remoteJidAlt: LID_X },
    pushName: 'Alice',
    messageType: 'conversation',
    message: { conversation: 'x03' },
    messageTimestamp: T,
    source: 'android',
    contextInfo: null,
  },
  {
    id: 'msg-x-04',
    instanceId: INST_A,
    key: { id: 'wa-x-04', remoteJid: PN_X, fromMe: true },
    pushName: null,
    messageType: 'conversation',
    message: { conversation: 'x04' },
    messageTimestamp: T,
    source: 'android',
    contextInfo: null,
  },
  {
    id: 'msg-x-05',
    instanceId: INST_A,
    key: { id: 'wa-x-05', remoteJid: PN_X, fromMe: false },
    pushName: 'Alice',
    messageType: 'conversation',
    message: { conversation: 'x05' },
    messageTimestamp: T + 1,
    source: 'android',
    contextInfo: null,
  },
  {
    id: 'msg-x-06',
    instanceId: INST_A,
    key: { id: 'wa-x-06', remoteJid: PN_X, fromMe: true },
    pushName: null,
    messageType: 'conversation',
    message: { conversation: 'x06' },
    messageTimestamp: T + 2,
    source: 'android',
    contextInfo: null,
  },
  {
    id: 'msg-x-07',
    instanceId: INST_A,
    key: { id: 'wa-x-07', remoteJid: PN_X, fromMe: false, remoteJidAlt: LID_X },
    pushName: 'Alice',
    messageType: 'conversation',
    message: { conversation: 'x07' },
    messageTimestamp: T + 3,
    source: 'android',
    contextInfo: null,
  },
  // Instance A — conversation Y (3 rows)
  {
    id: 'msg-y-01',
    instanceId: INST_A,
    key: { id: 'wa-y-01', remoteJid: PN_Y, fromMe: false },
    pushName: 'Bob',
    messageType: 'conversation',
    message: { conversation: 'y01' },
    messageTimestamp: T + 1,
    source: 'android',
    contextInfo: null,
  },
  {
    id: 'msg-y-02',
    instanceId: INST_A,
    key: { id: 'wa-y-02', remoteJid: PN_Y, fromMe: true },
    pushName: null,
    messageType: 'conversation',
    message: { conversation: 'y02' },
    messageTimestamp: T + 2,
    source: 'android',
    contextInfo: null,
  },
  {
    id: 'msg-y-03',
    instanceId: INST_A,
    key: { id: 'wa-y-03', remoteJid: PN_Y, fromMe: false, remoteJidAlt: LID_Y },
    pushName: 'Bob',
    messageType: 'conversation',
    message: { conversation: 'y03' },
    messageTimestamp: T + 4,
    source: 'android',
    contextInfo: null,
  },
  // Instance B — same conversation identifier as X to prove instance isolation
  {
    id: 'msg-b-01',
    instanceId: INST_B,
    key: { id: 'wa-b-01', remoteJid: PN_X, fromMe: false },
    pushName: 'Alice B',
    messageType: 'conversation',
    message: { conversation: 'b01' },
    messageTimestamp: T,
    source: 'android',
    contextInfo: null,
  },
  {
    id: 'msg-b-02',
    instanceId: INST_B,
    key: { id: 'wa-b-02', remoteJid: PN_X, fromMe: true },
    pushName: null,
    messageType: 'conversation',
    message: { conversation: 'b02' },
    messageTimestamp: T + 5,
    source: 'android',
    contextInfo: null,
  },
];

const DESC_X = ['msg-x-07', 'msg-x-06', 'msg-x-05', 'msg-x-04', 'msg-x-03', 'msg-x-02', 'msg-x-01'];
const ASC_X = [...DESC_X].reverse();

let prisma: any = null;
let svcA: any = null;
let svcB: any = null;
let httpServer: any = null;
let baseUrl = '';

function makeService(instanceId: string, repository: any) {
  const svc = Object.create(BaileysStartupService.prototype);
  svc.instance = { id: instanceId };
  svc.prismaRepository = repository;
  return svc;
}

function idsOf(result: any): string[] {
  return result.messages.records.map((record: any) => record.id);
}

function errorStatus(error: any): { status: number; message: string } {
  return { status: error.status, message: JSON.stringify(error.message) };
}

before(async () => {
  if (!hasDb) return;

  prisma = new PrismaClient({ datasources: { db: { url: process.env.FIND_MESSAGES_TEST_DB_URL } } });
  await prisma.messageUpdate.deleteMany();
  await prisma.message.deleteMany();
  await prisma.instance.deleteMany();

  await prisma.instance.createMany({
    data: [
      { id: INST_A, name: 'test-inst-a', connectionStatus: 'open' },
      { id: INST_B, name: 'test-inst-b', connectionStatus: 'open' },
    ],
  });
  await prisma.message.createMany({ data: rows as any });

  svcA = makeService(INST_A, prisma);
  svcB = makeService(INST_B, prisma);

  // HTTP harness: real ChatRouter, real guards, real schema + service,
  // error handler reproducing main.ts.
  waMonitor.waInstances['test-inst-a'] = svcA;

  const app = express();
  app.use(express.json());
  app.use('/chat', new ChatRouter(instanceExistsGuard, instanceLoggedGuard, authGuard.apikey).router);
  app.use((err: any, _req: any, res: any, next: any) => {
    if (err) {
      return res.status(err['status'] || 500).json({
        status: err['status'] || 500,
        error: err['error'] || 'Internal Server Error',
        response: { message: err['message'] || 'Internal Server Error' },
      });
    }
    next();
  });

  await new Promise<void>((resolve) => {
    httpServer = app.listen(0, '127.0.0.1', () => resolve());
  });
  baseUrl = `http://127.0.0.1:${httpServer.address().port}`;
});

after(async () => {
  if (httpServer) {
    await new Promise<void>((resolve, reject) => httpServer.close((error: any) => (error ? reject(error) : resolve())));
  }
  if (prisma) await prisma.$disconnect();
});

// ---------------------------------------------------------------------------
// Contract validation and query plan (no database required)
// ---------------------------------------------------------------------------

test('sort defaults to desc and builds composite orderBy (messageTimestamp + id)', () => {
  const plan = buildFindMessagesPlan(undefined, INST_A);
  assert.equal(plan.sort, 'desc');
  assert.deepEqual(plan.orderBy, [{ messageTimestamp: 'desc' }, { id: 'desc' }]);
  assert.equal(plan.offset, 50);
  assert.equal(plan.page, 1);
  assert.equal(plan.skip, 0);
  assert.equal(plan.take, 50);
  assert.equal(plan.where.instanceId, INST_A);
});

test('sort asc is applied to both orderBy keys and pagination math is offset/page', () => {
  const plan = buildFindMessagesPlan({ sort: 'asc', offset: 5, page: 3 } as any, INST_A);
  assert.deepEqual(plan.orderBy, [{ messageTimestamp: 'asc' }, { id: 'asc' }]);
  assert.equal(plan.skip, 10);
  assert.equal(plan.take, 5);
  assert.equal(plan.page, 3);
  assert.equal(plan.offset, 5);
});

test('invalid sort returns HTTP 400 payload', () => {
  for (const bad of ['banana', 'ASC', '', 123, null]) {
    assert.throws(
      () => buildFindMessagesPlan({ sort: bad } as any, INST_A),
      (error: any) => {
        const info = errorStatus(error);
        assert.equal(info.status, 400);
        assert.match(info.message, /Invalid sort/);
        return true;
      },
    );
  }
});

test('limit is rejected with HTTP 400 and points to offset', () => {
  for (const bad of [5, 0, '5', null]) {
    assert.throws(
      () => buildFindMessagesPlan({ limit: bad } as any, INST_A),
      (error: any) => {
        const info = errorStatus(error);
        assert.equal(info.status, 400);
        assert.match(info.message, /limit is not supported/);
        assert.match(info.message, /offset/);
        return true;
      },
    );
  }
});

test('offset and page must be positive integers (HTTP 400 otherwise)', () => {
  for (const bad of [
    { offset: 0 },
    { offset: -1 },
    { offset: 1.5 },
    { offset: '5' },
    { offset: null },
    { page: 0 },
    { page: -2 },
    { page: 1.5 },
    { page: '1' },
    { page: null },
  ]) {
    assert.throws(
      () => buildFindMessagesPlan(bad as any, INST_A),
      (error: any) => {
        const info = errorStatus(error);
        assert.equal(info.status, 400);
        assert.match(info.message, /Invalid (offset|page)/);
        return true;
      },
    );
  }
});

test('fromMe=false is included in the where clause and invalid fromMe is rejected', () => {
  const falsePlan = buildFindMessagesPlan({ where: { key: { fromMe: false } } } as any, INST_A);
  assert.deepEqual(falsePlan.where.AND, [{ key: { path: ['fromMe'], equals: false } }]);

  const truePlan = buildFindMessagesPlan({ where: { key: { fromMe: true } } } as any, INST_A);
  assert.deepEqual(truePlan.where.AND, [{ key: { path: ['fromMe'], equals: true } }]);

  assert.throws(
    () => buildFindMessagesPlan({ where: { key: { fromMe: 'false' } } } as any, INST_A),
    (error: any) => errorStatus(error).status === 400,
  );
});

test('pagination rejects unsafe values and products while preserving safe boundaries', () => {
  for (const query of [
    { offset: 1e20 },
    { offset: Number.MAX_SAFE_INTEGER + 1 },
    { page: Number.MAX_SAFE_INTEGER + 1 },
    { offset: 1e10, page: 1e10 },
    { offset: Number.MAX_SAFE_INTEGER, page: 3 },
  ]) {
    assert.throws(
      () => buildFindMessagesPlan(query as any, INST_A),
      (error: any) => errorStatus(error).status === 400,
    );
  }

  const largestOffset = buildFindMessagesPlan({ offset: Number.MAX_SAFE_INTEGER, page: 2 } as any, INST_A);
  assert.equal(largestOffset.take, Number.MAX_SAFE_INTEGER);
  assert.equal(largestOffset.skip, Number.MAX_SAFE_INTEGER);
  const largestPage = buildFindMessagesPlan({ offset: 1, page: Number.MAX_SAFE_INTEGER } as any, INST_A);
  assert.equal(largestPage.skip, Number.MAX_SAFE_INTEGER - 1);
});

test('timestamp bounds fit signed INT4 after timezone conversion and fractional truncation', () => {
  const plan = buildFindMessagesPlan(
    {
      where: {
        messageTimestamp: {
          gte: '1901-12-13T17:45:52-03:00',
          lte: '2038-01-19T00:14:07.999-03:00',
        },
      },
    } as any,
    INST_A,
  );
  assert.deepEqual(plan.where.messageTimestamp, { gte: -2147483648, lte: 2147483647 });
  for (const messageTimestamp of [
    { gte: '1901-12-13T20:45:51.999Z' },
    { lte: '1901-12-13T20:45:51.999Z' },
    { gte: '2038-01-19T03:14:08Z' },
    { lte: '2040-01-01T00:00:00Z' },
  ]) {
    assert.throws(
      () => buildFindMessagesPlan({ where: { messageTimestamp } } as any, INST_A),
      (error: any) => errorStatus(error).status === 400 && /supported timestamp range/.test(errorStatus(error).message),
    );
  }
});

test('source accepts the device enum and rejects invalid values before querying', () => {
  for (const source of ['ios', 'android', 'web', 'unknown', 'desktop']) {
    const plan = buildFindMessagesPlan({ where: { source } } as any, INST_A);
    assert.equal(plan.where.source, source);
  }
  for (const source of ['invalid-source', '', null, 1, false]) {
    assert.throws(
      () => buildFindMessagesPlan({ where: { source } } as any, INST_A),
      (error: any) => errorStatus(error).status === 400 && /Invalid source/.test(errorStatus(error).message),
    );
  }
});

test('optional JID filters never introduce empty OR objects', () => {
  const onlyMain = buildFindMessagesPlan({ where: { key: { remoteJid: PN_X } } } as any, INST_A);
  assert.deepEqual(onlyMain.where.AND, [{ key: { path: ['remoteJid'], equals: PN_X } }]);

  const onlyAlt = buildFindMessagesPlan({ where: { key: { remoteJidAlt: LID_X } } } as any, INST_A);
  assert.deepEqual(onlyAlt.where.AND, [{ key: { path: ['remoteJidAlt'], equals: LID_X } }]);

  const both = buildFindMessagesPlan({ where: { key: { remoteJid: PN_X, remoteJidAlt: LID_X } } } as any, INST_A);
  assert.deepEqual(both.where.AND, [
    {
      OR: [{ key: { path: ['remoteJid'], equals: PN_X } }, { key: { path: ['remoteJidAlt'], equals: LID_X } }],
    },
  ]);

  const none = buildFindMessagesPlan({ where: { key: {} } } as any, INST_A);
  assert.equal(none.where.AND, undefined);
  assert.deepEqual(JSON.stringify(none.where).includes('"OR"'), false);
});

test('timestamp range accepts gte only, lte only and both, converting to epoch seconds', () => {
  const gteOnly = buildFindMessagesPlan(
    { where: { messageTimestamp: { gte: '2026-12-14T14:00:01.000Z' } } } as any,
    INST_A,
  );
  assert.deepEqual(gteOnly.where.messageTimestamp, { gte: T + 1 });

  const lteOnly = buildFindMessagesPlan(
    { where: { messageTimestamp: { lte: '2026-12-14T11:00:02-03:00' } } } as any,
    INST_A,
  );
  assert.deepEqual(lteOnly.where.messageTimestamp, { lte: T + 2 });

  const both = buildFindMessagesPlan(
    {
      where: {
        messageTimestamp: {
          gte: '2026-12-14T14:00:01.000Z',
          lte: '2026-12-14T14:00:03.000Z',
        },
      },
    } as any,
    INST_A,
  );
  assert.deepEqual(both.where.messageTimestamp, { gte: T + 1, lte: T + 3 });
});

test('timestamp validation rejects malformed dates, missing timezone and inverted range', () => {
  const badFilters = [
    { gte: 'not-a-date' },
    { gte: '2026-02-30T14:00:00.000Z' },
    { gte: '2026-12-14T14:00:00' },
    { gte: '2026-12-14T25:00:00.000Z' },
    { gte: '2026-12-14T14:00:00.000+25:00' },
    { gte: 1700000000 },
    { gt: '2026-12-14T14:00:00.000Z' },
    {},
    { gte: '2026-12-14T14:00:02.000Z', lte: '2026-12-14T14:00:01.000Z' },
  ];

  for (const messageTimestamp of badFilters) {
    assert.throws(
      () => buildFindMessagesPlan({ where: { messageTimestamp } } as any, INST_A),
      (error: any) => errorStatus(error).status === 400,
    );
  }
});

// ---------------------------------------------------------------------------
// Database behavior (requires FIND_MESSAGES_TEST_DB_URL)
// ---------------------------------------------------------------------------

const dbSkip = hasDb ? false : 'FIND_MESSAGES_TEST_DB_URL not set';

test(
  'descending order is default and ascending order is real (with equal-timestamp tie-break by id)',
  { skip: dbSkip },
  async () => {
    const desc = await svcA.fetchMessages({ where: { key: { remoteJid: PN_X } } });
    assert.equal(desc.messages.total, 7);
    assert.deepEqual(idsOf(desc), DESC_X);

    const asc = await svcA.fetchMessages({ sort: 'asc', where: { key: { remoteJid: PN_X } } });
    assert.equal(asc.messages.total, 7);
    assert.deepEqual(idsOf(asc), ASC_X);

    // Messages at the same second are ordered by internal id in the same direction.
    const tieBlock = desc.messages.records.filter((r: any) => r.messageTimestamp === T).map((r: any) => r.id);
    assert.deepEqual(tieBlock, ['msg-x-04', 'msg-x-03', 'msg-x-02', 'msg-x-01']);
  },
);

test('page boundary splits equal timestamps deterministically and repeats are stable', { skip: dbSkip }, async () => {
  const page1 = await svcA.fetchMessages({
    sort: 'asc',
    offset: 3,
    page: 1,
    where: { key: { remoteJid: PN_X } },
  });
  const page2 = await svcA.fetchMessages({
    sort: 'asc',
    offset: 3,
    page: 2,
    where: { key: { remoteJid: PN_X } },
  });
  assert.deepEqual(idsOf(page1), ['msg-x-01', 'msg-x-02', 'msg-x-03']);
  assert.deepEqual(idsOf(page2), ['msg-x-04', 'msg-x-05', 'msg-x-06']);
  assert.equal(page1.messages.total, 7);
  assert.equal(page1.messages.pages, 3);
  assert.equal(page1.messages.currentPage, 1);
  assert.equal(page2.messages.currentPage, 2);

  // Same query repeated without changes returns the same boundary.
  for (let i = 0; i < 3; i++) {
    const again1 = await svcA.fetchMessages({
      sort: 'asc',
      offset: 3,
      page: 1,
      where: { key: { remoteJid: PN_X } },
    });
    const again2 = await svcA.fetchMessages({
      sort: 'asc',
      offset: 3,
      page: 2,
      where: { key: { remoteJid: PN_X } },
    });
    assert.deepEqual(idsOf(again1), idsOf(page1));
    assert.deepEqual(idsOf(again2), idsOf(page2));
  }

  // Descending boundary also splits the tie (msg-x-04 | msg-x-03 at T).
  const desc1 = await svcA.fetchMessages({ offset: 4, page: 1, where: { key: { remoteJid: PN_X } } });
  const desc2 = await svcA.fetchMessages({ offset: 4, page: 2, where: { key: { remoteJid: PN_X } } });
  assert.deepEqual(idsOf(desc1), ['msg-x-07', 'msg-x-06', 'msg-x-05', 'msg-x-04']);
  assert.deepEqual(idsOf(desc2), ['msg-x-03', 'msg-x-02', 'msg-x-01']);
});

test('walking every page of a static set yields no duplicates or omissions', { skip: dbSkip }, async () => {
  for (const sort of ['asc', 'desc'] as const) {
    const expected = sort === 'asc' ? ASC_X : DESC_X;
    const collected: string[] = [];
    const totalPages = Math.ceil(expected.length / 2);
    for (let page = 1; page <= totalPages; page++) {
      const result = await svcA.fetchMessages({
        sort,
        offset: 2,
        page,
        where: { key: { remoteJid: PN_X } },
      });
      assert.equal(result.messages.total, 7);
      assert.equal(result.messages.pages, totalPages);
      assert.equal(result.messages.currentPage, page);
      collected.push(...idsOf(result));
    }
    assert.deepEqual(collected, expected);
    assert.equal(new Set(collected).size, expected.length);
  }
});

test('page beyond the last returns records=[] with total and pages preserved', { skip: dbSkip }, async () => {
  const result = await svcA.fetchMessages({
    sort: 'asc',
    offset: 3,
    page: 4,
    where: { key: { remoteJid: PN_X } },
  });
  assert.equal(result.messages.total, 7);
  assert.equal(result.messages.pages, 3);
  assert.equal(result.messages.currentPage, 4);
  assert.deepEqual(result.messages.records, []);
});

test('fromMe=true and fromMe=false both filter and count correctly', { skip: dbSkip }, async () => {
  const falseX = await svcA.fetchMessages({
    where: { key: { remoteJid: PN_X, fromMe: false } },
    sort: 'asc',
  });
  assert.equal(falseX.messages.total, 5);
  assert.deepEqual(idsOf(falseX), ['msg-x-01', 'msg-x-02', 'msg-x-03', 'msg-x-05', 'msg-x-07']);
  assert.ok(falseX.messages.records.every((r: any) => r.key.fromMe === false));

  const trueX = await svcA.fetchMessages({
    where: { key: { remoteJid: PN_X, fromMe: true } },
    sort: 'asc',
  });
  assert.equal(trueX.messages.total, 2);
  assert.deepEqual(idsOf(trueX), ['msg-x-04', 'msg-x-06']);
  assert.ok(trueX.messages.records.every((r: any) => r.key.fromMe === true));

  // Without a JID filter, false must not silently disappear.
  const falseAll = await svcA.fetchMessages({ where: { key: { fromMe: false } } });
  assert.equal(falseAll.messages.total, 7);
  assert.ok(falseAll.messages.records.every((r: any) => r.key.fromMe === false));

  const trueAll = await svcA.fetchMessages({ where: { key: { fromMe: true } } });
  assert.equal(trueAll.messages.total, 3);
  assert.ok(trueAll.messages.records.every((r: any) => r.key.fromMe === true));
});

test('timestamp filters accept one bound or both, inclusive, with timezone offsets', { skip: dbSkip }, async () => {
  const gteOnly = await svcA.fetchMessages({
    sort: 'asc',
    where: { key: { remoteJid: PN_X }, messageTimestamp: { gte: '2026-12-14T14:00:01.000Z' } },
  });
  assert.deepEqual(idsOf(gteOnly), ['msg-x-05', 'msg-x-06', 'msg-x-07']);
  assert.equal(gteOnly.messages.total, 3);

  const lteOnly = await svcA.fetchMessages({
    sort: 'asc',
    where: { key: { remoteJid: PN_X }, messageTimestamp: { lte: '2026-12-14T14:00:01.000Z' } },
  });
  assert.deepEqual(idsOf(lteOnly), ['msg-x-01', 'msg-x-02', 'msg-x-03', 'msg-x-04', 'msg-x-05']);
  assert.equal(lteOnly.messages.total, 5);

  const both = await svcA.fetchMessages({
    sort: 'asc',
    where: {
      key: { remoteJid: PN_X },
      messageTimestamp: {
        gte: '2026-12-14T11:00:01-03:00',
        lte: '2026-12-14T11:00:02-03:00',
      },
    },
  });
  assert.deepEqual(idsOf(both), ['msg-x-05', 'msg-x-06']);
  assert.equal(both.messages.total, 2);

  const sameBound = await svcA.fetchMessages({
    sort: 'asc',
    where: {
      key: { remoteJid: PN_X },
      messageTimestamp: {
        gte: '2026-12-14T14:00:01.000Z',
        lte: '2026-12-14T14:00:01.000Z',
      },
    },
  });
  assert.deepEqual(idsOf(sameBound), ['msg-x-05']);
});

test('timestamp filters also count other conversations and keep totals after filtering', { skip: dbSkip }, async () => {
  const gteAll = await svcA.fetchMessages({
    sort: 'asc',
    offset: 2,
    page: 1,
    where: { messageTimestamp: { gte: '2026-12-14T14:00:01.000Z' } },
  });
  // A has 6 messages at >= T+1: x05, x06, x07, y01, y02, y03
  assert.equal(gteAll.messages.total, 6);
  assert.equal(gteAll.messages.pages, 3);
  // At T+1, msg-x-05 and msg-y-01 tie on timestamp and are ordered by id asc.
  assert.deepEqual(idsOf(gteAll), ['msg-x-05', 'msg-y-01']);

  const page2 = await svcA.fetchMessages({
    sort: 'asc',
    offset: 2,
    page: 2,
    where: { messageTimestamp: { gte: '2026-12-14T14:00:01.000Z' } },
  });
  assert.deepEqual(idsOf(page2), ['msg-x-06', 'msg-y-02']);
  assert.equal(page2.messages.total, 6);
});

test('internal id and WhatsApp key.id remain distinct filters', { skip: dbSkip }, async () => {
  const internal = await svcA.fetchMessages({ where: { id: 'msg-x-02' } });
  assert.deepEqual(idsOf(internal), ['msg-x-02']);
  assert.equal(internal.messages.total, 1);

  const wrongInternal = await svcA.fetchMessages({ where: { id: 'wa-x-02' } });
  assert.equal(wrongInternal.messages.total, 0);
  assert.deepEqual(idsOf(wrongInternal), []);

  const whatsapp = await svcA.fetchMessages({ where: { key: { id: 'wa-x-02' } } });
  assert.deepEqual(idsOf(whatsapp), ['msg-x-02']);
  assert.equal(whatsapp.messages.total, 1);

  const wrongWhatsapp = await svcA.fetchMessages({ where: { key: { id: 'msg-x-02' } } });
  assert.equal(wrongWhatsapp.messages.total, 0);
  assert.deepEqual(idsOf(wrongWhatsapp), []);
});

test(
  'JID filters isolate conversations, alternate JIDs, other chats and other instances',
  { skip: dbSkip },
  async () => {
    // Main JID only: 7 rows of chat X, never chat Y and never instance B.
    const mainOnly = await svcA.fetchMessages({
      sort: 'asc',
      where: { key: { remoteJid: PN_X } },
    });
    assert.deepEqual(idsOf(mainOnly), ASC_X);
    assert.equal(mainOnly.messages.total, 7);
    assert.ok(mainOnly.messages.records.every((r: any) => r.instanceId === INST_A));

    // Alternate JID only: rows whose key.remoteJidAlt is LID_X.
    const altOnly = await svcA.fetchMessages({
      sort: 'asc',
      where: { key: { remoteJidAlt: LID_X } },
    });
    assert.deepEqual(idsOf(altOnly), ['msg-x-03', 'msg-x-07']);
    assert.equal(altOnly.messages.total, 2);

    // Both JIDs: OR between the two predicates, still scoped to instance A.
    const bothJids = await svcA.fetchMessages({
      sort: 'asc',
      where: { key: { remoteJid: PN_X, remoteJidAlt: LID_X } },
    });
    assert.deepEqual(idsOf(bothJids), ASC_X);
    assert.equal(bothJids.messages.total, 7);

    // Other conversation Y only, even when querying by its own alternate JID.
    const chatY = await svcA.fetchMessages({
      sort: 'asc',
      where: { key: { remoteJid: PN_Y } },
    });
    assert.deepEqual(idsOf(chatY), ['msg-y-01', 'msg-y-02', 'msg-y-03']);
    const chatYAlt = await svcA.fetchMessages({ where: { key: { remoteJidAlt: LID_Y } } });
    assert.deepEqual(idsOf(chatYAlt), ['msg-y-03']);

    // Same conversation identifier on instance B returns only B rows.
    const instanceB = await svcB.fetchMessages({
      sort: 'asc',
      where: { key: { remoteJid: PN_X } },
    });
    assert.deepEqual(idsOf(instanceB), ['msg-b-01', 'msg-b-02']);
    assert.equal(instanceB.messages.total, 2);
    assert.ok(instanceB.messages.records.every((r: any) => r.instanceId === INST_B));

    // Filtering never crosses instances even without a JID filter.
    const allA = await svcA.fetchMessages({ offset: 50, page: 1 });
    assert.equal(allA.messages.total, 10);
    assert.ok(allA.messages.records.every((r: any) => r.instanceId === INST_A));
  },
);

test('pagination and totals reflect filters before pagination', { skip: dbSkip }, async () => {
  const filtered = await svcA.fetchMessages({
    sort: 'asc',
    offset: 2,
    page: 1,
    where: {
      key: { remoteJid: PN_X, fromMe: false },
      messageTimestamp: { gte: '2026-12-14T14:00:01.000Z' },
    },
  });
  // Matching: msg-x-05 and msg-x-07
  assert.equal(filtered.messages.total, 2);
  assert.equal(filtered.messages.pages, 1);
  assert.equal(filtered.messages.currentPage, 1);
  assert.deepEqual(idsOf(filtered), ['msg-x-05', 'msg-x-07']);

  const beyond = await svcA.fetchMessages({
    offset: 2,
    page: 2,
    where: {
      key: { remoteJid: PN_X, fromMe: false },
      messageTimestamp: { gte: '2026-12-14T14:00:01.000Z' },
    },
  });
  assert.equal(beyond.messages.total, 2);
  assert.equal(beyond.messages.pages, 1);
  assert.deepEqual(beyond.messages.records, []);
});

test('service rejects invalid parameters with HTTP 400 error shape', { skip: dbSkip }, async () => {
  const invalidQueries = [
    { sort: 'banana' },
    { sort: 'ASC' },
    { limit: 5 },
    { offset: 0 },
    { page: 0 },
    { offset: 1.5 },
    { where: { key: { fromMe: 'false' } } },
    { where: { messageTimestamp: { gte: '2026-02-30T14:00:00.000Z' } } },
    {
      where: {
        messageTimestamp: {
          gte: '2026-12-14T14:00:02.000Z',
          lte: '2026-12-14T14:00:01.000Z',
        },
      },
    },
  ];

  for (const query of invalidQueries) {
    await assert.rejects(
      () => svcA.fetchMessages(query),
      (error: any) => {
        assert.equal(error.status, 400);
        assert.equal(error.error, 'Bad Request');
        assert.ok(Array.isArray(error.message));
        return true;
      },
    );
  }
});

// ---------------------------------------------------------------------------
// HTTP contract through the real router/guards/schema/service
// ---------------------------------------------------------------------------

async function postFindMessages(body: any) {
  const response = await fetch(`${baseUrl}/chat/findMessages/test-inst-a`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      apikey: process.env.AUTHENTICATION_API_KEY,
    },
    body: JSON.stringify(body),
  });
  return { status: response.status, body: await response.json() };
}

test('HTTP 200 returns the documented envelope and applies sort/filters/pagination', { skip: dbSkip }, async () => {
  const response = await postFindMessages({
    where: { key: { remoteJid: PN_X } },
    sort: 'asc',
    offset: 3,
    page: 2,
  });
  assert.equal(response.status, 200);
  assert.deepEqual(Object.keys(response.body), ['messages']);
  assert.deepEqual(Object.keys(response.body.messages).sort(), ['currentPage', 'pages', 'records', 'total']);
  assert.equal(response.body.messages.total, 7);
  assert.equal(response.body.messages.pages, 3);
  assert.equal(response.body.messages.currentPage, 2);
  assert.deepEqual(idsOf(response.body), ['msg-x-04', 'msg-x-05', 'msg-x-06']);

  const filtered = await postFindMessages({
    where: {
      key: { remoteJid: PN_X, fromMe: false },
      messageTimestamp: { gte: '2026-12-14T14:00:01.000Z' },
    },
    sort: 'asc',
    offset: 2,
    page: 1,
  });
  assert.equal(filtered.status, 200);
  assert.equal(filtered.body.messages.total, 2);
  assert.equal(filtered.body.messages.pages, 1);
  assert.deepEqual(idsOf(filtered.body), ['msg-x-05', 'msg-x-07']);

  const beyond = await postFindMessages({
    where: { key: { remoteJid: PN_X } },
    sort: 'asc',
    offset: 3,
    page: 4,
  });
  assert.equal(beyond.status, 200);
  assert.deepEqual(beyond.body.messages.records, []);
  assert.equal(beyond.body.messages.total, 7);
});

test('HTTP 400 is returned for invalid sort, limit, offset, page and timestamps', { skip: dbSkip }, async () => {
  const cases = [
    { body: { sort: 'banana' }, match: /Invalid sort/ },
    { body: { limit: 5 }, match: /limit is not supported/ },
    { body: { offset: 0 }, match: /Invalid offset/ },
    { body: { page: 0 }, match: /Invalid page/ },
    {
      body: { where: { messageTimestamp: { gte: '2026-02-30T14:00:00.000Z' } } },
      match: /not a valid date/,
    },
    {
      body: {
        where: {
          messageTimestamp: {
            gte: '2026-12-14T14:00:02.000Z',
            lte: '2026-12-14T14:00:01.000Z',
          },
        },
      },
      match: /Invalid timestamp range/,
    },
  ];

  for (const scenario of cases) {
    const response = await postFindMessages(scenario.body);
    assert.equal(response.status, 400);
    assert.equal(response.body.status, 400);
    assert.equal(response.body.error, 'Bad Request');
    assert.match(JSON.stringify(response.body.response.message), scenario.match);
  }
});

test('HTTP 400 rejects unsafe pagination instead of passing it to Prisma', { skip: dbSkip }, async () => {
  for (const body of [
    { offset: 1e20 },
    { page: Number.MAX_SAFE_INTEGER + 1 },
    { offset: 1e10, page: 1e10 },
    { offset: Number.MAX_SAFE_INTEGER, page: 3 },
  ]) {
    const response = await postFindMessages(body);
    assert.equal(response.status, 400);
    assert.match(JSON.stringify(response.body.response.message), /Invalid (offset|page|pagination)/);
  }
});

test('HTTP 400 rejects timestamps outside INT4 instead of failing in PostgreSQL', { skip: dbSkip }, async () => {
  for (const messageTimestamp of [
    { gte: '2040-01-01T00:00:00Z' },
    { lte: '2040-01-01T00:00:00Z' },
    { gte: '1901-12-13T20:45:51.999Z' },
    { lte: '2038-01-19T03:14:08Z' },
  ]) {
    const response = await postFindMessages({ where: { messageTimestamp } });
    assert.equal(response.status, 400);
    assert.match(JSON.stringify(response.body.response.message), /supported timestamp range/);
  }
});

test('HTTP validates source against the device enum', { skip: dbSkip }, async () => {
  const invalid = await postFindMessages({ where: { source: 'invalid-source' } });
  assert.equal(invalid.status, 400);
  assert.match(JSON.stringify(invalid.body.response.message), /Invalid source/);

  const valid = await postFindMessages({ where: { source: 'android' } });
  assert.equal(valid.status, 200);
  assert.equal(valid.body.messages.total, 10);
  assert.ok(valid.body.messages.records.every((record: any) => record.source === 'android'));
});

test('HTTP 200 preserves safe pagination and signed INT4 boundary queries', { skip: dbSkip }, async () => {
  const largestOffset = await postFindMessages({ offset: Number.MAX_SAFE_INTEGER, page: 1 });
  assert.equal(largestOffset.status, 200);
  assert.equal(largestOffset.body.messages.total, 10);
  assert.equal(largestOffset.body.messages.records.length, 10);

  const largestPage = await postFindMessages({ offset: 1, page: Number.MAX_SAFE_INTEGER });
  assert.equal(largestPage.status, 200);
  assert.equal(largestPage.body.messages.currentPage, Number.MAX_SAFE_INTEGER);
  assert.equal(largestPage.body.messages.total, 10);
  assert.deepEqual(largestPage.body.messages.records, []);

  const fullRange = await postFindMessages({
    where: { messageTimestamp: { gte: '1901-12-13T20:45:52Z', lte: '2038-01-19T03:14:07.999Z' } },
  });
  assert.equal(fullRange.status, 200);
  assert.equal(fullRange.body.messages.total, 10);
  for (const messageTimestamp of [{ gte: '2038-01-19T03:14:07Z' }, { lte: '1901-12-13T20:45:52Z' }]) {
    const empty = await postFindMessages({ where: { messageTimestamp } });
    assert.equal(empty.status, 200);
    assert.equal(empty.body.messages.total, 0);
    assert.deepEqual(empty.body.messages.records, []);
  }
});
