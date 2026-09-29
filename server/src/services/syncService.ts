import { prisma } from '../config/database';

const ALLOWED_ENTITIES = ['Order', 'Sheet', 'Company', 'Courier'];
const ALLOWED_OPERATIONS = ['CREATE', 'UPDATE', 'DELETE'];

export interface SyncOperation {
  entityType: string;
  entityId: string;
  operation: string;
  payload: Record<string, unknown>;
  timestamp: Date;
}

export class SyncService {
  async logChange(operation: SyncOperation) {
    if (!ALLOWED_ENTITIES.includes(operation.entityType)) {
      throw new Error(`نوع كيان غير صالح: ${operation.entityType}`);
    }
    if (!ALLOWED_OPERATIONS.includes(operation.operation)) {
      throw new Error(`عملية غير صالحة: ${operation.operation}`);
    }

    return prisma.syncLog.create({
      data: {
        entityType: operation.entityType,
        entityId: operation.entityId,
        operation: operation.operation,
        payloadJson: JSON.stringify(operation.payload),
      },
    });
  }

  async getUnsyncedChanges(limit = 100) {
    return prisma.syncLog.findMany({
      where: { synced: false },
      orderBy: { createdAt: 'asc' },
      take: Math.min(limit, 500),
    });
  }

  async markSynced(ids: string[]) {
    return prisma.syncLog.updateMany({
      where: { id: { in: ids } },
      data: { synced: true, syncedAt: new Date() },
    });
  }

  async applyRemoteChanges(changes: Array<{
    entityType: string;
    entityId: string;
    operation: string;
    payload: Record<string, any>;
  }>) {
    const results = { applied: 0, errors: [] as string[] };

    // Process in batches of 50
    const batchSize = 50;
    for (let i = 0; i < changes.length; i += batchSize) {
      const batch = changes.slice(i, i + batchSize);
      await prisma.$transaction(async (tx) => {
        for (const change of batch) {
          try {
            if (!ALLOWED_ENTITIES.includes(change.entityType)) {
              results.errors.push(`${change.entityType}:${change.entityId} - نوع كيان غير صالح`);
              continue;
            }
            if (!ALLOWED_OPERATIONS.includes(change.operation)) {
              results.errors.push(`${change.entityType}:${change.entityId} - عملية غير صالحة`);
              continue;
            }
            await this.applyChangeWithTx(tx, change);
            results.applied++;
          } catch (error) {
            results.errors.push(`${change.entityType}:${change.entityId} - ${error instanceof Error ? error.message : 'خطأ غير معروف'}`);
          }
        }
      });
    }

    return results;
  }

  private async applyChangeWithTx(tx: unknown, change: {
    entityType: string;
    entityId: string;
    operation: string;
    payload: Record<string, unknown>;
  }) {
    const { entityType, entityId, operation, payload } = change;

    // Whitelist allowed fields per entity to prevent mass-assignment
    const allowedFields: Record<string, string[]> = {
      Order: ['status', 'subStatus', 'collectedAmount', 'courierId', 'courierName', 'sheetNumber', 'holdReason', 'postponedUntil', 'reverseWaybill', 'partialDetails', 'deliveredAt', 'previousStatus'],
      Sheet: ['orderIdsJson', 'courierName', 'zone'],
      Company: ['name', 'code', 'phone', 'commission', 'notes'],
      Courier: ['name', 'phone', 'zone', 'commission', 'isActive'],
    };

    const fields = allowedFields[entityType] || [];
    const safeData: Record<string, unknown> = {};
    for (const field of fields) {
      if (field in payload) {
        safeData[field] = payload[field];
      }
    }

    const model = (tx as unknown as Record<string, {
      create: (args: unknown) => Promise<unknown>;
      update: (args: unknown) => Promise<unknown>;
      delete: (args: unknown) => Promise<unknown>;
    }>)[entityType.toLowerCase()];
    if (!model) return;

    switch (operation) {
      case 'CREATE':
        await model.create({ data: safeData });
        break;
      case 'UPDATE':
        await model.update({ where: { id: entityId }, data: safeData });
        break;
      case 'DELETE':
        await model.delete({ where: { id: entityId } });
        break;
    }
  }

  async getSyncStatus() {
    const [pending, total] = await Promise.all([
      prisma.syncLog.count({ where: { synced: false } }),
      prisma.syncLog.count(),
    ]);

    return { pending, total, synced: total - pending };
  }

  async cleanupOldLogs() {
    const count = await prisma.syncLog.count({ where: { synced: true } });
    if (count > 10000) {
      await prisma.$transaction(async (tx) => {
        const toDelete = await tx.syncLog.findMany({
          where: { synced: true },
          orderBy: { syncedAt: 'asc' },
          take: count - 10000,
          select: { id: true },
        });

        if (toDelete.length > 0) {
          await tx.syncLog.deleteMany({
            where: { id: { in: toDelete.map((l) => l.id) } },
          });
        }
      });
    }
  }
}

export const syncService = new SyncService();
