import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@/generated/prisma/client";

const globalForPrisma = globalThis as unknown as { prisma?: PrismaClient };

/** A client for one database. The wait covers a sleeping Neon database waking up. */
export const connect = (connectionString = process.env.DATABASE_URL) =>
  new PrismaClient({ adapter: new PrismaPg({ connectionString, connectionTimeoutMillis: 15_000 }) });

export const db = globalForPrisma.prisma ?? connect();

if (process.env.NODE_ENV !== "production") globalForPrisma.prisma = db;
