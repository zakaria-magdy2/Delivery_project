import { PrismaClient } from '@prisma/client';
import { logger } from './logger';
import { nodeEnv } from './env';

const globalForPrisma = globalThis as unknown as { prisma: PrismaClient };

export const prisma = globalForPrisma.prisma || new PrismaClient({
  log: nodeEnv === 'development'
    ? ['error', 'warn']
    : ['error'],
});

globalForPrisma.prisma = prisma;

export async function connectDatabase() {
  try {
    await prisma.$connect();
    logger.info('Database connected');
  } catch (error) {
    logger.error('Database connection failed', { error });
    throw error;
  }
}

export async function disconnectDatabase() {
  try {
    await prisma.$disconnect();
    logger.info('Database disconnected');
  } catch (error) {
    logger.error('Database disconnect error', { error });
  }
}

export default prisma;
