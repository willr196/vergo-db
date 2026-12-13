import os from 'node:os'
import { PrismaClient } from '@prisma/client'
import { PrismaPg } from '@prisma/adapter-pg'
import { COUNT_DB_QUERIES, countQuery } from './lib/dbQueryCount'

/**
 * Prisma 7 reaches Postgres through node-postgres, the driver the session
 * store has used against Neon all along, with the same DATABASE_URL. TLS comes
 * from the URL's sslmode, with the certificate checked, as for the session
 * store.
 *
 * Timeouts are what Prisma 6 did, because node-postgres would otherwise wait
 * forever for a connection (site/store.ts relies on a dead database failing
 * within seconds) and drop idle connections after 10 seconds.
 *
 * The pool size is not Prisma 6's (CPUs x 2 + 1). On Fly's shared-cpu-1x that
 * is 3, and the admin's busier answers run 10 or more queries side by side
 * (the Ops dashboard, Staff, a worker's profile): with 3 connections they
 * queued, each round trip to Neon about 15-20ms. 10 per machine, two machines,
 * is well inside Neon's connection limit. DB_POOL_MAX overrides it.
 */
const POOL_MAX = Number(process.env.DB_POOL_MAX) > 0
  ? Number(process.env.DB_POOL_MAX)
  : Math.max(10, os.availableParallelism() * 2 + 1)

const adapter = new PrismaPg({
  connectionString: process.env.DATABASE_URL,
  max: POOL_MAX,
  connectionTimeoutMillis: 5_000, // Prisma 6's connect_timeout
  idleTimeoutMillis: 300_000, // Prisma 6's max_idle_connection_lifetime
})

// With LOG_DB_QUERIES=1 every query is counted (lib/dbQueryCount.ts); otherwise no query logging at all.
export const prisma: PrismaClient = COUNT_DB_QUERIES
  ? (new PrismaClient({ adapter, log: [{ emit: 'event', level: 'query' }] }) as unknown as PrismaClient)
  : new PrismaClient({ adapter })

if (COUNT_DB_QUERIES) (prisma as unknown as { $on: (e: 'query', fn: () => void) => void }).$on('query', countQuery)
