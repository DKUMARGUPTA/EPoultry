import { PrismaClient } from '@prisma/client';

const globalForPrisma = globalThis;
export const db =
  globalForPrisma._taulcamPrisma ||
  new PrismaClient({ log: ['error', 'warn'] });

if (process.env.NODE_ENV !== 'production') {
  globalForPrisma._taulcamPrisma = db;
}
