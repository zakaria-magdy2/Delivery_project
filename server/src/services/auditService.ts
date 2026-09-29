import { prisma } from '../config/database';
import { Prisma } from '@prisma/client';
import { Request } from 'express';
import { logger } from '../config/logger';

export interface AuditLogData {
  userId?: string;
  userName?: string;
  action: string;
  entityType: string;
  entityId?: string;
  details?: Record<string, unknown>;
  ip?: string;
}

function getClientIp(req: Request): string {
  return (req.headers['x-forwarded-for'] as string)?.split(',')[0]?.trim()
    || req.headers['x-real-ip'] as string
    || req.socket.remoteAddress
    || 'unknown';
}

export async function auditLog(data: AuditLogData): Promise<void> {
  try {
    await prisma.auditLog.create({
      data: {
        userId: data.userId,
        userName: data.userName,
        action: data.action,
        entityType: data.entityType,
        entityId: data.entityId,
        details: data.details ? (data.details as unknown as Prisma.InputJsonValue) : undefined,
        ip: data.ip,
      },
    });
  } catch (err) {
    // Audit logging should never crash the app — just log and continue
    logger.error('Audit log failed:', err);
  }
}

// Helper to extract audit data from request
export function auditFromReq(req: Request, action: string, entityType: string, entityId?: string, details?: Record<string, unknown>) {
  return auditLog({
    userId: req.user?.id,
    userName: req.user?.name,
    action,
    entityType,
    entityId,
    details,
    ip: getClientIp(req),
  });
}
