import { Query } from '@api/repository/repository.service';
import { BadRequestException } from '@exceptions';
import { DeviceMessage, Message, Prisma } from '@prisma/client';

export type FindMessagesSort = 'asc' | 'desc';

export type FindMessagesPlan = {
  where: Prisma.MessageWhereInput;
  orderBy: Prisma.MessageOrderByWithRelationInput[];
  skip: number;
  take: number;
  page: number;
  offset: number;
  sort: FindMessagesSort;
};

type KeyFilters = {
  id?: unknown;
  fromMe?: unknown;
  participant?: unknown;
  remoteJid?: unknown;
  remoteJidAlt?: unknown;
};

const DEFAULT_PAGE_SIZE = 50;
const DEFAULT_PAGE = 1;
const MIN_MESSAGE_TIMESTAMP = -2_147_483_648;
const MAX_MESSAGE_TIMESTAMP = 2_147_483_647;

// ISO-8601 date-time with an explicit timezone (Z or +/-HH:MM).
// A timezone is mandatory so the instant never depends on the host timezone.
const ISO_8601_WITH_TIMEZONE =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,9}))?)?(Z|([+-])(\d{2}):(\d{2}))$/;

const TIMESTAMP_FORMAT_ERROR =
  'must be an ISO-8601 date-time string with timezone, e.g. "2026-12-14T14:00:00.000Z" or "2026-12-14T11:00:00-03:00"';

function parseTimestampToEpochMs(value: unknown, field: string): number {
  if (typeof value !== 'string') {
    throw new BadRequestException(`where.messageTimestamp.${field} ${TIMESTAMP_FORMAT_ERROR}`);
  }

  const match = ISO_8601_WITH_TIMEZONE.exec(value);
  if (!match) {
    throw new BadRequestException(`where.messageTimestamp.${field} ${TIMESTAMP_FORMAT_ERROR}`);
  }

  const [, year, month, day, hour, minute, second = '0', fraction = '', zone, sign, tzHour, tzMinute] = match;

  if (zone !== 'Z') {
    const offsetHours = Number(tzHour);
    const offsetMinutes = Number(tzMinute);
    if (offsetHours > 23 || offsetMinutes > 59) {
      throw new BadRequestException(`where.messageTimestamp.${field} has an invalid timezone offset: "${value}"`);
    }
  }

  const millis = Number((fraction + '000').slice(0, 3));
  const offsetMinutes = zone === 'Z' ? 0 : (sign === '+' ? 1 : -1) * (Number(tzHour) * 60 + Number(tzMinute));
  const epochMs =
    Date.UTC(Number(year), Number(month) - 1, Number(day), Number(hour), Number(minute), Number(second), millis) -
    offsetMinutes * 60_000;

  if (!Number.isFinite(epochMs)) {
    throw new BadRequestException(`where.messageTimestamp.${field} is not a valid date: "${value}"`);
  }

  // Date.UTC normalizes impossible values (e.g. 2026-02-30 -> 2026-03-02).
  // Rebuild the local components from the resulting instant to reject them.
  const check = new Date(epochMs + offsetMinutes * 60_000);
  const sameComponents =
    check.getUTCFullYear() === Number(year) &&
    check.getUTCMonth() === Number(month) - 1 &&
    check.getUTCDate() === Number(day) &&
    check.getUTCHours() === Number(hour) &&
    check.getUTCMinutes() === Number(minute) &&
    check.getUTCSeconds() === Number(second);

  if (!sameComponents) {
    throw new BadRequestException(`where.messageTimestamp.${field} is not a valid date: "${value}"`);
  }

  // Message.messageTimestamp is a signed INT4 in the existing database schema.
  const epochSeconds = Math.floor(epochMs / 1000);
  if (epochSeconds < MIN_MESSAGE_TIMESTAMP || epochSeconds > MAX_MESSAGE_TIMESTAMP) {
    throw new BadRequestException(
      `where.messageTimestamp.${field} is outside the supported timestamp range: ${MIN_MESSAGE_TIMESTAMP} to ${MAX_MESSAGE_TIMESTAMP} epoch seconds`,
    );
  }

  return epochMs;
}

function assertOptionalNonEmptyString(value: unknown, field: string) {
  if (value !== undefined && (typeof value !== 'string' || value.length === 0)) {
    throw new BadRequestException(`${field} must be a non-empty string`);
  }
}

export function buildFindMessagesPlan(query: Query<Message> | undefined, instanceId: string): FindMessagesPlan {
  const raw = (query ?? {}) as unknown as {
    where?: {
      id?: unknown;
      source?: unknown;
      messageType?: unknown;
      messageTimestamp?: unknown;
      key?: unknown;
    };
    sort?: unknown;
    offset?: unknown;
    page?: unknown;
    limit?: unknown;
  };

  if (raw.limit !== undefined) {
    throw new BadRequestException(
      'limit is not supported by chat/findMessages; use offset (page size) and page (1-based) instead',
    );
  }

  let sort: FindMessagesSort;
  if (raw.sort === undefined) {
    sort = 'desc';
  } else if (raw.sort === 'asc' || raw.sort === 'desc') {
    sort = raw.sort;
  } else {
    throw new BadRequestException(`Invalid sort "${String(raw.sort)}": allowed values are "asc" and "desc"`);
  }

  const offset = raw.offset === undefined ? DEFAULT_PAGE_SIZE : raw.offset;
  if (!Number.isSafeInteger(offset) || (offset as number) < 1) {
    throw new BadRequestException(
      `Invalid offset "${String(offset)}": offset must be a positive safe integer (page size)`,
    );
  }

  const page = raw.page === undefined ? DEFAULT_PAGE : raw.page;
  if (!Number.isSafeInteger(page) || (page as number) < 1) {
    throw new BadRequestException(`Invalid page "${String(page)}": page must be a positive safe integer (1-based)`);
  }

  const skip = (offset as number) * ((page as number) - 1);
  if (!Number.isSafeInteger(skip)) {
    throw new BadRequestException('Invalid pagination: offset * (page - 1) must be a safe integer');
  }

  const whereInput = (raw.where ?? {}) as {
    id?: unknown;
    source?: unknown;
    messageType?: unknown;
    messageTimestamp?: unknown;
    key?: unknown;
  };

  assertOptionalNonEmptyString(whereInput.id, 'where.id');

  if (whereInput.source !== undefined && !Object.values(DeviceMessage).includes(whereInput.source as DeviceMessage)) {
    throw new BadRequestException(
      `Invalid source: where.source must be one of ${Object.values(DeviceMessage).join(', ')}`,
    );
  }

  let messageTimestamp: Prisma.IntFilter | undefined;
  if (whereInput.messageTimestamp !== undefined) {
    const timestampFilter = whereInput.messageTimestamp;
    if (typeof timestampFilter !== 'object' || timestampFilter === null || Array.isArray(timestampFilter)) {
      throw new BadRequestException('where.messageTimestamp must be an object with gte and/or lte');
    }

    const bounds = timestampFilter as Record<string, unknown>;
    for (const key of Object.keys(bounds)) {
      if (key !== 'gte' && key !== 'lte') {
        throw new BadRequestException(
          `Unsupported field "where.messageTimestamp.${key}": allowed fields are "gte" and "lte"`,
        );
      }
    }

    const hasGte = bounds.gte !== undefined && bounds.gte !== null;
    const hasLte = bounds.lte !== undefined && bounds.lte !== null;
    if (!hasGte && !hasLte) {
      throw new BadRequestException('where.messageTimestamp must contain at least one of "gte" or "lte"');
    }

    const gteMs = hasGte ? parseTimestampToEpochMs(bounds.gte, 'gte') : undefined;
    const lteMs = hasLte ? parseTimestampToEpochMs(bounds.lte, 'lte') : undefined;

    if (gteMs !== undefined && lteMs !== undefined && gteMs > lteMs) {
      throw new BadRequestException(
        'Invalid timestamp range: where.messageTimestamp.gte must be less than or equal to where.messageTimestamp.lte',
      );
    }

    messageTimestamp = {};
    if (gteMs !== undefined) {
      messageTimestamp.gte = Math.floor(gteMs / 1000);
    }
    if (lteMs !== undefined) {
      messageTimestamp.lte = Math.floor(lteMs / 1000);
    }
  }

  let keyFilters: KeyFilters = {};
  if (whereInput.key !== undefined) {
    if (typeof whereInput.key !== 'object' || whereInput.key === null || Array.isArray(whereInput.key)) {
      throw new BadRequestException('where.key must be an object');
    }
    keyFilters = whereInput.key as KeyFilters;
  }

  assertOptionalNonEmptyString(keyFilters.id, 'where.key.id');
  assertOptionalNonEmptyString(keyFilters.participant, 'where.key.participant');
  assertOptionalNonEmptyString(keyFilters.remoteJid, 'where.key.remoteJid');
  assertOptionalNonEmptyString(keyFilters.remoteJidAlt, 'where.key.remoteJidAlt');

  if (keyFilters.fromMe !== undefined && typeof keyFilters.fromMe !== 'boolean') {
    throw new BadRequestException('where.key.fromMe must be a boolean');
  }

  const and: Prisma.MessageWhereInput[] = [];

  if (keyFilters.id !== undefined) {
    and.push({ key: { path: ['id'], equals: keyFilters.id as string } });
  }
  if (keyFilters.fromMe !== undefined) {
    and.push({ key: { path: ['fromMe'], equals: keyFilters.fromMe as boolean } });
  }
  if (keyFilters.participant !== undefined) {
    and.push({ key: { path: ['participant'], equals: keyFilters.participant as string } });
  }

  // remoteJid and remoteJidAlt are alternative addresses of the same conversation.
  // Build only the predicates explicitly requested, without relying on how
  // the query engine handles empty objects inside OR.
  const jidFilters: Prisma.MessageWhereInput[] = [];
  if (keyFilters.remoteJid !== undefined) {
    jidFilters.push({ key: { path: ['remoteJid'], equals: keyFilters.remoteJid as string } });
  }
  if (keyFilters.remoteJidAlt !== undefined) {
    jidFilters.push({ key: { path: ['remoteJidAlt'], equals: keyFilters.remoteJidAlt as string } });
  }
  if (jidFilters.length === 1) {
    and.push(jidFilters[0]);
  } else if (jidFilters.length > 1) {
    and.push({ OR: jidFilters });
  }

  const where: Prisma.MessageWhereInput = {
    instanceId,
    ...(whereInput.id !== undefined ? { id: whereInput.id as string } : {}),
    ...(whereInput.source !== undefined ? { source: whereInput.source as Message['source'] } : {}),
    ...(whereInput.messageType !== undefined ? { messageType: whereInput.messageType as string } : {}),
    ...(messageTimestamp ? { messageTimestamp } : {}),
    ...(and.length > 0 ? { AND: and } : {}),
  };

  const orderBy: Prisma.MessageOrderByWithRelationInput[] = [{ messageTimestamp: sort }, { id: sort }];

  return {
    where,
    orderBy,
    skip,
    take: offset as number,
    page: page as number,
    offset: offset as number,
    sort,
  };
}
