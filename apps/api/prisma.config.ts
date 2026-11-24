/**
 * Where the Prisma CLI (migrate, db execute, studio) connects. The app itself
 * connects through src/prisma.ts.
 *
 * Migrations use DIRECT_DATABASE_URL (Neon's unpooled endpoint) when it is set,
 * otherwise DATABASE_URL, each from the environment first and then .env: the
 * order scripts/guard-db-target.js checks before any of them runs. Since
 * Prisma 7 the CLI reads neither .env nor these URLs from schema.prisma.
 */
import 'dotenv/config';
import { defineConfig } from 'prisma/config';

const url = process.env.DIRECT_DATABASE_URL || process.env.DATABASE_URL;

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: { path: 'prisma/migrations' },
  // prisma generate needs no database, so the Docker build runs without one.
  ...(url ? { datasource: { url } } : {}),
});
