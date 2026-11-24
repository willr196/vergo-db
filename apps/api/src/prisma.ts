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
 * The pool is set to what Prisma 6 did, because node-postgres would otherwise
 * wait forever for a connection (site/store.ts relies on a dead database
 * failing within seconds), drop idle connections after 10 seconds, and open up
 * to 10 per machine.
 */
const adapter = new PrismaPg({
  connectionString: process.env.DATABASE_URL,
  max: os.availableParallelism() * 2 + 1, // Prisma 6's connection_limit
  connectionTimeoutMillis: 5_000, // Prisma 6's connect_timeout
  idleTimeoutMillis: 300_000, // Prisma 6's max_idle_connection_lifetime
})

// With LOG_DB_QUERIES=1 every query is counted (lib/dbQueryCount.ts); otherwise no query logging at all.
export const prisma: PrismaClient = COUNT_DB_QUERIES
  ? (new PrismaClient({ adapter, log: [{ emit: 'event', level: 'query' }] }) as unknown as PrismaClient)
  : new PrismaClient({ adapter })

if (COUNT_DB_QUERIES) (prisma as unknown as { $on: (e: 'query', fn: () => void) => void }).$on('query', countQuery)
