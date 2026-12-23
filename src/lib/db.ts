import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@/generated/prisma/client";

const globalForPrisma = globalThis as unknown as { prisma?: PrismaClient };

/** A client for one database. The wait covers a sleeping Neon database waking up. */
export const connect = (connectionString = process.env.DATABASE_URL) =>
  new PrismaClient({
    // Neon's URLs say sslmode=require, which the driver treats as verify-full and warns about on
    // every start. Saying verify-full keeps the same check without the noise.
    adapter: new PrismaPg({ connectionString: connectionString?.replace(/([?&]sslmode=)require\b/, "$1verify-full"), connectionTimeoutMillis: 15_000 }),
  });

export const db = globalForPrisma.prisma ?? connect();

if (process.env.NODE_ENV !== "production") globalForPrisma.prisma = db;
