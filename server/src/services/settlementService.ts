import { prisma } from '../config/database';
import { Prisma } from '@prisma/client';

// الأوردرات المؤهلة ماليا: المسلمة فقط (كل الأنواع الفرعية) بشرط عدم تقفيلها مسبقا.
// CR والملغي غير مولدين للعمولة إطلاقا — يبقيان للمسار التشغيلي (مرتجعات) فقط.
const ELIGIBLE_STATUSES = ['OK'] as const;

type OrderRow = Prisma.OrderGetPayload<{ include: { timeline: true } }>;

export interface CourierShare {
  courierId: string | null;
  courierName: string;
  orderIds: string[];
  count: number;
  payout: number;
}

export interface SettlementOrderRow {
  id: string;
  waybill: string;
  customerName: string;
  phone: string;
  codAmount: number;
  collectedAmount: number | null;
  status: string;
  subStatus: string | null;
  courierName: string | null;
  sheetNumber: string | null;
}

export interface CompanyBlock {
  companyId: string | null;
  companyName: string;
  sheetNumbers: string[];
  orderIds: string[];
  orders: SettlementOrderRow[];
  ordersCount: number;
  collectedTotal: number;
  companyCommissionTotal: number;
  courierPayoutsTotal: number;
  companyDue: number;
  officeNet: number;
  couriers: CourierShare[];
  closedRecord?: Record<string, unknown> | null;
  isFullyClosed: boolean;
}

const round2 = (n: number): number => Math.round(n * 100) / 100;

function collectedOf(o: {
  subStatus: string | null;
  collectedAmount: number | null;
  codAmount: number;
}): number {
  if (o.subStatus === 'FULL') return o.collectedAmount ?? o.codAmount;
  return o.collectedAmount ?? 0;
}

export class SettlementService {
  private async loadMaps() {
    const [companies, couriers] = await Promise.all([
      prisma.company.findMany(),
      prisma.courier.findMany(),
    ]);
    return {
      companyById: new Map(companies.map(c => [c.id, c])),
      courierById: new Map(couriers.map(c => [c.id, c])),
    };
  }

  // العمولة فقط للأوردرات المسلمة — CR والملغي وغير المؤهل = صفر مهما كانت التجاوزات
  private companyCommissionPerOrder(
    o: { status: string; companyCommission: number | null; companyId: string | null },
    companyById: Map<string, { commission: number | null }>
  ): number {
    if (o.status !== 'OK') return 0;
    if (typeof o.companyCommission === 'number') return o.companyCommission;
    if (o.companyId) return companyById.get(o.companyId)?.commission ?? 0;
    return 0;
  }

  private courierPayoutPerOrder(
    o: { status: string; courierCommission: number | null; courierId: string | null },
    courierById: Map<string, { commission: number }>
  ): number {
    if (o.status !== 'OK') return 0;
    if (typeof o.courierCommission === 'number') return o.courierCommission;
    if (o.courierId) return courierById.get(o.courierId)?.commission ?? 0;
    return 0;
  }

  private buildBlock(
    companyId: string | null,
    companyName: string,
    orders: OrderRow[],
    companyById: Map<string, { commission: number | null }>,
    courierById: Map<string, { commission: number }>
  ): Omit<CompanyBlock, 'closedRecord' | 'sheetNumbers' | 'isFullyClosed'> & { orderIds: string[] } {
    let collectedTotal = 0;
    let companyCommissionTotal = 0;
    let courierPayoutsTotal = 0;
    const courierMap = new Map<string, CourierShare>();

    for (const o of orders) {
      collectedTotal += collectedOf(o);
      companyCommissionTotal += this.companyCommissionPerOrder(o, companyById);
      const payout = this.courierPayoutPerOrder(o, courierById);
      courierPayoutsTotal += payout;

      const key = o.courierId || o.courierName || 'بدون مندوب';
      const entry = courierMap.get(key) || {
        courierId: o.courierId,
        courierName: o.courierName || 'بدون مندوب',
        orderIds: [] as string[],
        count: 0,
        payout: 0,
      };
      entry.orderIds.push(o.id);
      entry.count += 1;
      entry.payout = round2(entry.payout + payout);
      courierMap.set(key, entry);
    }

    collectedTotal = round2(collectedTotal);
    companyCommissionTotal = round2(companyCommissionTotal);
    courierPayoutsTotal = round2(courierPayoutsTotal);

    return {
      companyId,
      companyName,
      orderIds: orders.map(o => o.id),
      orders: orders.map(o => ({
        id: o.id,
        waybill: o.waybill,
        customerName: o.customerName,
        phone: o.phone,
        codAmount: o.codAmount,
        collectedAmount: o.collectedAmount,
        status: o.status,
        subStatus: o.subStatus,
        courierName: o.courierName,
        sheetNumber: o.sheetNumber,
      })),
      ordersCount: orders.length,
      collectedTotal,
      companyCommissionTotal,
      courierPayoutsTotal,
      companyDue: round2(collectedTotal - companyCommissionTotal),
      officeNet: round2(companyCommissionTotal - courierPayoutsTotal),
      couriers: [...courierMap.values()].sort((a, b) => b.payout - a.payout),
    };
  }

  private companyKey(o: { companyId: string | null; companyName: string }): string {
    return o.companyId || `name:${o.companyName}`;
  }

  private async findEligibleOrders(filter: {
    sheetNumbers?: string[];
    companyId?: string;
    companyName?: string;
  }) {
    const where: Prisma.OrderWhereInput = {
      status: { in: [...ELIGIBLE_STATUSES] },
      settlementId: null,
    };
    if (filter.sheetNumbers && filter.sheetNumbers.length > 0) {
      where.sheetNumber = { in: filter.sheetNumbers };
    }
    if (filter.companyId) {
      where.companyId = filter.companyId;
    } else if (filter.companyName) {
      where.companyName = filter.companyName;
    }
    return prisma.order.findMany({
      where,
      orderBy: { shippingDate: 'asc' },
      include: { timeline: { orderBy: { time: 'desc' } } },
    });
  }

  // معاينة محسوبة بدون أي تغيير — groups حسب الشركة
  async preview(filter: { sheetNumbers?: string[]; companyId?: string; companyName?: string }): Promise<{
    companies: CompanyBlock[];
    totals: {
      ordersCount: number;
      collectedTotal: number;
      companyCommissionTotal: number;
      courierPayoutsTotal: number;
      companyDue: number;
      officeNet: number;
    };
  }> {
    const orders = await this.findEligibleOrders(filter);
    const { companyById, courierById } = await this.loadMaps();

    const groups = new Map<string, { companyId: string | null; companyName: string; list: OrderRow[] }>();
    for (const o of orders) {
      const key = this.companyKey(o);
      const g = groups.get(key) || { companyId: o.companyId, companyName: o.companyName, list: [] };
      g.list.push(o);
      groups.set(key, g);
    }

    const sheetNumbers = [...new Set(orders.map(o => o.sheetNumber).filter(Boolean))] as string[];
    const companies: CompanyBlock[] = [];
    for (const g of groups.values()) {
      const block = this.buildBlock(g.companyId, g.companyName, g.list, companyById, courierById);
      const sheetsOfCompany = [...new Set(g.list.map(o => o.sheetNumber).filter(Boolean))] as string[];
      const closedRecord = await prisma.settlement.findFirst({
        where: {
          companyName: g.companyName,
          ...(g.companyId ? { companyId: g.companyId } : { companyId: null }),
          sheetNumber: { in: sheetsOfCompany.length > 0 ? sheetsOfCompany : ['__none__'] },
        },
        orderBy: { closedAt: 'desc' },
      });
      companies.push({
        ...block,
        sheetNumbers: sheetsOfCompany,
        closedRecord,
        isFullyClosed: !!closedRecord && block.ordersCount === 0,
      });
    }
    // الشركات المغلقة بالكامل (لها سجل ولا أوردرات مؤهلة) تظهر بشارة مغلقة بدل الاختفاء
    const involvedSheets = [
      ...new Set([
        ...(filter.sheetNumbers || []),
        ...orders.map(o => o.sheetNumber).filter(Boolean),
      ]),
    ] as string[];
    if (involvedSheets.length > 0) {
      const pastRecords = await prisma.settlement.findMany({
        where: {
          sheetNumber: { in: involvedSheets },
          ...(filter.companyId
            ? { companyId: filter.companyId }
            : filter.companyName
              ? { companyName: filter.companyName }
              : {}),
        },
        orderBy: { closedAt: 'desc' },
      });
      const present = new Set(
        companies.map(c => `${c.companyId || ''}|${c.companyName}|${c.sheetNumbers.join(',')}`)
      );
      for (const rec of pastRecords) {
        const key = `${rec.companyId || ''}|${rec.companyName}|${rec.sheetNumber}`;
        if (present.has(key)) continue;
        present.add(key);
        companies.push({
          companyId: rec.companyId,
          companyName: rec.companyName,
          sheetNumbers: [rec.sheetNumber],
          orderIds: [],
          orders: [],
          ordersCount: 0,
          collectedTotal: 0,
          companyCommissionTotal: 0,
          courierPayoutsTotal: 0,
          companyDue: 0,
          officeNet: 0,
          couriers: [],
          closedRecord: rec as unknown as Record<string, unknown>,
          isFullyClosed: true,
        });
      }
    }

    companies.sort((a, b) => b.companyCommissionTotal - a.companyCommissionTotal);

    const totals = {
      ordersCount: orders.length,
      collectedTotal: round2(companies.reduce((s, c) => s + c.collectedTotal, 0)),
      companyCommissionTotal: round2(companies.reduce((s, c) => s + c.companyCommissionTotal, 0)),
      courierPayoutsTotal: round2(companies.reduce((s, c) => s + c.courierPayoutsTotal, 0)),
      companyDue: round2(companies.reduce((s, c) => s + c.companyDue, 0)),
      officeNet: round2(companies.reduce((s, c) => s + c.officeNet, 0)),
    };

    return { companies, totals };
  }

  // تقفيل شركة داخل شيتات محددة — سجل مستقل لكل (شيت + شركة) في معاملة واحدة
  async close(
    filter: { sheetNumbers: string[]; companyId?: string; companyName?: string },
    closedBy?: string
  ): Promise<{ records: Record<string, unknown>[]; settledOrderIds: string[] }> {
    if (!filter.sheetNumbers || filter.sheetNumbers.length === 0) {
      throw new Error('حدد شيتا واحدا على الأقل للتقفيل');
    }
    if (!filter.companyId && !filter.companyName) {
      throw new Error('حدد الشركة المطلوب تقفيلها');
    }

    const orders = await this.findEligibleOrders(filter);
    if (orders.length === 0) {
      const existing = await prisma.settlement.findMany({
        where: {
          sheetNumber: { in: filter.sheetNumbers },
          ...(filter.companyId ? { companyId: filter.companyId } : {}),
        },
        take: 1,
      });
      if (existing.length > 0) {
        throw new Error('تم تقفيل هذه الشركة لهذا الشيت من قبل — لا يمكن التقفيل مرتين');
      }
      throw new Error('لا توجد أوردرات مؤهلة للتقفيل في النطاق المحدد');
    }

    const { companyById, courierById } = await this.loadMaps();
    const targetCompanyId = filter.companyId ?? orders[0].companyId;
    const targetCompanyName = filter.companyName ?? orders[0].companyName;

    // تجميع الأوردرات المؤهلة حسب الشيت — سجل مستقل لكل شيت
    const bySheet = new Map<string, typeof orders>();
    for (const o of orders) {
      const sn = o.sheetNumber || 'بدون شيت';
      const list = bySheet.get(sn) || [];
      list.push(o);
      bySheet.set(sn, list);
    }

    const records: Record<string, unknown>[] = [];
    const settledOrderIds: string[] = [];

    await prisma.$transaction(async tx => {
      for (const [sheetNumber, list] of bySheet) {
        const dup = await tx.settlement.findFirst({
          where: {
            sheetNumber,
            ...(targetCompanyId ? { companyId: targetCompanyId } : { companyId: null }),
            companyName: targetCompanyName,
          },
        });
        if (dup) {
          throw new Error(`تم تقفيل ${targetCompanyName} لشيت ${sheetNumber} من قبل — لا يمكن التقفيل مرتين`);
        }

        const block = this.buildBlock(targetCompanyId, targetCompanyName, list, companyById, courierById);

        const record = await tx.settlement.create({
          data: {
            sheetNumber,
            companyId: targetCompanyId,
            companyName: targetCompanyName,
            orderIdsJson: JSON.stringify(block.orderIds),
            ordersCount: block.ordersCount,
            collectedTotal: block.collectedTotal,
            companyCommissionTotal: block.companyCommissionTotal,
            courierPayoutsTotal: block.courierPayoutsTotal,
            companyDue: block.companyDue,
            officeNet: block.officeNet,
            couriersJson: JSON.stringify(block.couriers),
            status: 'Closed',
            closedBy: closedBy || undefined,
          },
        });

        const ids = block.orderIds;
        await tx.order.updateMany({
          where: { id: { in: ids } },
          data: { status: 'COLLECTED', settlementId: record.id },
        });
        await tx.timelineEvent.createMany({
          data: ids.map(orderId => ({
            orderId,
            title: 'توريد وتصفية الحساب للشركة (COLLECTED)',
            time: new Date(),
            userName: closedBy || undefined,
            notes: `تقفيل ${targetCompanyName} — شيت ${sheetNumber}`,
          })),
        });

        records.push({ ...record });
        settledOrderIds.push(...ids);
      }
    });

    return { records, settledOrderIds };
  }

  async list(filter: { sheetNumber?: string; companyId?: string }): Promise<Record<string, unknown>[]> {
    return prisma.settlement.findMany({
      where: {
        ...(filter.sheetNumber ? { sheetNumber: filter.sheetNumber } : {}),
        ...(filter.companyId ? { companyId: filter.companyId } : {}),
      },
      orderBy: { closedAt: 'desc' },
      take: 200,
    }) as unknown as Record<string, unknown>[];
  }
}

export const settlementService = new SettlementService();
