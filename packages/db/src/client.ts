/**
 * How a Prisma client is made, in one place: every process, script and test asks
 * this file for one, so the connection settings below apply everywhere.
 */
import { PrismaPg } from '@prisma/adapter-pg';

import { Prisma, PrismaClient } from './generated/client';

export type { PrismaClient };

/**
 * Prisma's tagged-template helpers, re-exported so a caller never reaches into
 * `../generated/client` for them.
 *
 * `Prisma.sql` and `Prisma.raw` are what make a parameterised raw query
 * possible at all: the full-text search in `apps/api` has to interpolate
 * `DOCUMENT_SEARCH_VECTOR` -- a frozen constant of ours -- as SQL, while the
 * user's search text stays a bound parameter. The alternative is
 * `$queryRawUnsafe` with the search text concatenated in, which is the textbook
 * injection.
 */
export { Prisma };

/** How long a query waits for a free connection, or for Postgres to answer at all. */
const CONNECTION_TIMEOUT_MS = 10_000;

export interface ClientOptions {
  /** Overrides `DATABASE_URL`, so a caller that already validated its config passes it in. */
  readonly url?: string;
  /** Query logging. Off by default. */
  readonly logQueries?: boolean;
}

/**
 * The `pg` driver ignores `schema` and `connection_limit` in the URL, which Prisma's
 * own engine used to read, and waits for a connection forever by default.
 */
export function driverSettings(url: string): {
  pool: {
    connectionString: string;
    connectionTimeoutMillis: number;
    options: string;
    max?: number;
  };
  schema: string | undefined;
} {
  const params = new URL(url).searchParams;
  const limit = Number(params.get('connection_limit'));
  return {
    pool: {
      connectionString: url,
      connectionTimeoutMillis: CONNECTION_TIMEOUT_MS,
      // The adapter drops time zone offsets, so the session has to be in UTC.
      options: '-c TimeZone=UTC',
      ...(limit > 0 && { max: limit }),
    },
    schema: params.get('schema') ?? undefined,
  };
}

export function createPrismaClient(options: ClientOptions = {}): PrismaClient {
  const url = options.url ?? process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL is not set');
  const { pool, schema } = driverSettings(url);
  return new PrismaClient({
    adapter: new PrismaPg(pool, { schema }),
    log: options.logQueries === true ? ['query', 'warn', 'error'] : ['warn', 'error'],
  });
}

/**
 * Prove Postgres answers, or throw a sentence that says why.
 *
 * `$connect()` does not do this: with the `pg` driver it opens nothing, so it
 * succeeds against a database that is not there. And a refused connection arrives
 * as an error with an empty message and only a code.
 */
export async function pingDatabase(prisma: Pick<PrismaClient, '$queryRaw'>): Promise<void> {
  try {
    await prisma.$queryRaw`SELECT 1`;
  } catch (error) {
    const { code, meta } = error as {
      code?: string;
      meta?: { driverAdapterError?: { cause?: { originalMessage?: string; kind?: string } } };
    };
    const cause = meta?.driverAdapterError?.cause;
    throw new Error(
      `Cannot reach Postgres: ${cause?.originalMessage ?? cause?.kind ?? code ?? String(error)}`,
      { cause: error },
    );
  }
}
