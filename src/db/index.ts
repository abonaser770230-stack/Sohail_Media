import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import * as schema from './schema.ts';

declare global {
  var _postgresPool: Pool | undefined;
  var _postgresPoolPatched: boolean | undefined;
}

const TRANSIENT_PG_CODES = new Set([
  'EPIPE',
  'ECONNRESET',
  'ECONNABORTED',
  'ETIMEDOUT',
  'ECONNREFUSED',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'ENOENT',
  '57P01', // admin_shutdown
  '57P02', // crash_shutdown
  '57P03', // cannot_connect_now
  '57P04', // database_dropped / restarting
  '08000', // connection_exception
  '08003', // connection_does_not_exist
  '08006', // connection_failure
  '08001', // sqlclient_unable_to_establish_sqlconnection
  '08004', // sqlserver_rejected_establishment_of_sqlconnection
]);

export function isTransientDbError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as {
    code?: string;
    errno?: string | number;
    message?: string;
    cause?: unknown;
    errors?: unknown[];
  };
  if (e.code && TRANSIENT_PG_CODES.has(e.code)) return true;
  if (typeof e.errno === 'string' && TRANSIENT_PG_CODES.has(e.errno)) return true;
  const msg = String(e.message || '');
  if (
    /write EPIPE|read ECONNRESET|ECONNRESET|EPIPE|ETIMEDOUT|connect ENOENT|\.s\.PGSQL|Connection terminated unexpectedly|Connection terminated|Client has encountered a connection error|server closed the connection unexpectedly|socket hang up|the database system is starting up|timeout exceeded when trying to connect/i.test(
      msg,
    )
  ) {
    return true;
  }
  if (Array.isArray(e.errors)) {
    for (const inner of e.errors) {
      if (isTransientDbError(inner)) return true;
    }
  }
  if (e.cause && e.cause !== err) {
    return isTransientDbError(e.cause);
  }
  return false;
}

const RETRY_DELAYS_MS = [150, 350, 650, 1100, 1800, 2500];

function patchPoolWithRetry(target: Pool): void {
  const flagged = target as unknown as { __suhailPatched?: boolean };
  if (flagged.__suhailPatched) return;
  flagged.__suhailPatched = true;
  global._postgresPoolPatched = true;

  const originalQuery = target.query.bind(target) as (...args: unknown[]) => unknown;
  const originalConnect = target.connect.bind(target) as (...args: unknown[]) => unknown;

  (target as unknown as { query: (...args: unknown[]) => unknown }).query = function (
    ...args: unknown[]
  ): unknown {
    // Only wrap Promise-style calls (no callback argument) used by Drizzle & async/await
    const hasCallback = typeof args[args.length - 1] === 'function';
    if (hasCallback) {
      return originalQuery(...args);
    }

    const executeWithRetry = async (attempt: number): Promise<unknown> => {
      try {
        return await (originalQuery(...args) as Promise<unknown>);
      } catch (err) {
        if (attempt < RETRY_DELAYS_MS.length && isTransientDbError(err)) {
          await new Promise((resolve) => setTimeout(resolve, RETRY_DELAYS_MS[attempt]));
          return executeWithRetry(attempt + 1);
        }
        throw err;
      }
    };

    return executeWithRetry(0);
  };

  (target as unknown as { connect: (...args: unknown[]) => unknown }).connect = function (
    ...args: unknown[]
  ): unknown {
    const hasCallback = typeof args[0] === 'function';
    if (hasCallback) {
      return originalConnect(...args);
    }

    const connectWithRetry = async (attempt: number): Promise<unknown> => {
      try {
        return await (originalConnect() as Promise<unknown>);
      } catch (err) {
        if (attempt < RETRY_DELAYS_MS.length && isTransientDbError(err)) {
          await new Promise((resolve) => setTimeout(resolve, RETRY_DELAYS_MS[attempt]));
          return connectWithRetry(attempt + 1);
        }
        throw err;
      }
    };

    return connectWithRetry(0);
  };
}

const hasDatabaseConfig = Boolean(
  process.env['SQL_HOST'] || process.env['DATABASE_URL'] || process.env['SUPABASE_DB_URL'],
);

function createMockPool(): Pool {
  console.warn('[AI Studio] PostgreSQL not connected (SQL_HOST not set) — running with in-memory mock database stub.');
  const emptyResult = { rows: [], rowCount: 0, command: 'SELECT', oid: 0, fields: [] };
  const mockClient = {
    query: async () => emptyResult,
    release: () => undefined,
    on: () => mockClient,
    removeListener: () => mockClient,
  };
  const mockPool = {
    query: async (...args: unknown[]) => {
      const maybeCb = args[args.length - 1];
      if (typeof maybeCb === 'function') {
        (maybeCb as (err: null, res: typeof emptyResult) => void)(null, emptyResult);
        return undefined;
      }
      return emptyResult;
    },
    connect: async (cb?: (err: null, client: typeof mockClient, done: () => void) => void) => {
      if (typeof cb === 'function') {
        cb(null, mockClient, () => undefined);
        return undefined;
      }
      return mockClient;
    },
    end: async () => undefined,
    on: () => mockPool,
    removeListener: () => mockPool,
  };
  return mockPool as unknown as Pool;
}

export const createPool = (): Pool => {
  if (!global._postgresPool) {
    if (!hasDatabaseConfig) {
      global._postgresPool = createMockPool();
      return global._postgresPool;
    }

    global._postgresPool = new Pool({
      host: process.env['SQL_HOST'],
      user: process.env['SQL_USER'],
      password: process.env['SQL_PASSWORD'],
      database: process.env['SQL_DB_NAME'],
      max: 10,
      min: 0,
      idleTimeoutMillis: 30000,
      connectionTimeoutMillis: 20000,
      keepAlive: true,
      keepAliveInitialDelayMillis: 10000,
      allowExitOnIdle: false,
    });

    global._postgresPool.on('error', (err) => {
      if (isTransientDbError(err)) {
        return;
      }
      console.error('Unexpected error on idle SQL pool client:', err);
    });
  }
  patchPoolWithRetry(global._postgresPool);
  return global._postgresPool;
};

const pool: Pool = createPool();
export const db = drizzle(pool, { schema });
export { pool };
