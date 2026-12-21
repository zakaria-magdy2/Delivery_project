import { prisma } from '../config/database';
import { Prisma } from '@prisma/client';
import { AppError } from '../utils/errors';
import { cairoMidnightUTC, cairoToday } from './egyptTime';
import { round2 } from './finance';

/**
 * supplyPaymentService — مدفوعات نقدية حرة مقابل إقفال شركة.
 *
 * ليست توريد متحصلات (CompanySupply: تسليم متحصلات أوردرات مختارة) —
 * الدفعة حركة نقدية باتجاه صريح: TO_COMPANY (المكتب يدفع للشركة)
 * أو FROM_COMPANY (الشركة تدفع للمكتب، مثل سداد استحقاق عمولات CR).
 * تُحتسب الأرصدة اشتقاقا من السجلات الثابتة (لا عدادات مخزنة تنحرف):
 *   remaining = companyNet - paidToCompany + paidFromCompany - paidViaSupplies
 * قواعد منع التجاوز: الدفعة لا تتجاوز المعلق في اتجاهها، والموجب فقط،
 * والتزامن يُسلسل بقفل استشاري لكل إقفال + قيد فرادة المفتاح المكرر.
 */

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export type PaymentDirection = 'TO_COMPANY' | 'FROM_COMPANY';

export interface ClosureBalance {
  closureId: string;
  companyNet: number;
  paidToCompany: number;
  paidFromCompany: number;
  paidViaSupplies: number;
  /** المتبقي من منظور المكتب تجاه الشركة: موجب = مستحق للشركة، سالب = مستحق على الشركة. */
  remaining: number;
  paymentCount: number;
}

export class SupplyPaymentService {
  /** رصيد إقفال مشتق دائما من السجلات (لا يُخزَّن ولا يُصفَّر تلقائيا). */
  async balance(closureId: string): Promise<ClosureBalance> {
    const rec = await prisma.companyClosure.findUnique({ where: { id: closureId } });
    if (!rec) throw new AppError('سجل الإقفال غير موجود', 404, 'CLOSURE_NOT_FOUND');
    const [payments, supplies] = await Promise.all([
      prisma.supplyPayment.findMany({ where: { closureId, status: 'Completed' } }),
      prisma.companySupply.findMany({ where: { closureId, status: 'Completed' } }),
    ]);
    let paidToCompany = 0;
    let paidFromCompany = 0;
    for (const p of payments) {
      if (p.direction === 'TO_COMPANY') paidToCompany = round2(paidToCompany + p.amount);
      else if (p.direction === 'FROM_COMPANY') paidFromCompany = round2(paidFromCompany + p.amount);
    }
    const paidViaSupplies = round2(supplies.reduce((s, r) => s + r.amountReceived, 0));
    const remaining = round2(rec.companyNet - paidToCompany + paidFromCompany - paidViaSupplies);
    return {
      closureId,
      companyNet: rec.companyNet,
      paidToCompany,
      paidFromCompany,
      paidViaSupplies,
      remaining,
      paymentCount: payments.length,
    };
  }

  /**
   * إنشاء دفعة — ذرية: قفل استشاري لكل إقفال يُسلسل الكتّاب المتزامنين،
   * ثم إعادة حساب الرصيد داخل المعاملة قبل الكتابة، ثم القيد الفريد يمنع
   * التكرار بنفس المفتاح. أي تجاوز أو اتجاه خاطئ يُرفض قبل الكتابة.
   */
  async create(
    input: {
      closureId: string;
      direction: PaymentDirection;
      amount: number;
      paidAt?: string;
      reference?: string;
      idempotencyKey?: string;
      notes?: string;
    },
    createdBy?: string
  ): Promise<{ payment: Record<string, unknown>; balance: ClosureBalance }> {
    const closureId = String(input.closureId || '').trim();
    if (!closureId) throw new AppError('حدد الإقفال', 400, 'VALIDATION_ERROR');
    if (input.direction !== 'TO_COMPANY' && input.direction !== 'FROM_COMPANY') {
      throw new AppError('اتجاه الدفعة يجب أن يكون TO_COMPANY أو FROM_COMPANY', 400, 'VALIDATION_ERROR');
    }
    if (!Number.isFinite(input.amount) || input.amount <= 0) {
      throw new AppError('مبلغ الدفعة يجب أن يكون رقما موجبا', 400, 'INVALID_AMOUNT');
    }
    const amount = round2(input.amount);
    let paidDay: Date;
    if (input.paidAt !== undefined) {
      if (!DATE_RE.test(input.paidAt)) {
        throw new AppError('صيغة تاريخ الدفعة يجب أن تكون YYYY-MM-DD', 400, 'VALIDATION_ERROR');
      }
      paidDay = cairoMidnightUTC(input.paidAt);
    } else {
      paidDay = cairoMidnightUTC(cairoToday());
    }
    const key = (input.idempotencyKey || '').trim() || null;

    try {
      return await prisma.$transaction(async tx => {
        // تسلسل كتّاب هذا الإقفال فقط — إقفالات أخرى لا تتأثر
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${closureId}))`;
        const rec = await tx.companyClosure.findUnique({ where: { id: closureId } });
        if (!rec) throw new AppError('سجل الإقفال غير موجود', 404, 'CLOSURE_NOT_FOUND');
        if (rec.status !== 'Open') {
          throw new AppError('لا يمكن الدفع على إقفال ملغي — الإقفالات السارية فقط تقبل مدفوعات', 400, 'INVALID_STATE');
        }
        const payments = await tx.supplyPayment.findMany({ where: { closureId, status: 'Completed' } });
        const supplies = await tx.companySupply.findMany({ where: { closureId, status: 'Completed' } });
        let paidTo = 0;
        let paidFrom = 0;
        for (const p of payments) {
          if (p.direction === 'TO_COMPANY') paidTo = round2(paidTo + p.amount);
          else if (p.direction === 'FROM_COMPANY') paidFrom = round2(paidFrom + p.amount);
        }
        const paidSup = round2(supplies.reduce((s, r) => s + r.amountReceived, 0));
        const remaining = round2(rec.companyNet - paidTo + paidFrom - paidSup);

        if (input.direction === 'TO_COMPANY') {
          if (remaining <= 0) {
            throw new AppError('لا مستحق للشركة في هذا الإقفال — الدفع إليها مرفوض (تجاوز)', 400, 'OVERPAYMENT');
          }
          if (amount > remaining) {
            throw new AppError(`المبلغ (${amount}) يتجاوز المتبقي للشركة (${remaining}) — سجّل دفعة جزئية مساوية أو أقل`, 400, 'OVERPAYMENT');
          }
        } else {
          if (remaining >= 0) {
            throw new AppError('لا مستحق على الشركة في هذا الإقفال — الدفع منها مرفوض (تجاوز)', 400, 'OVERPAYMENT');
          }
          if (amount > -remaining) {
            throw new AppError(`المبلغ (${amount}) يتجاوز المتبقي على الشركة (${-remaining}) — سجّل دفعة جزئية مساوية أو أقل`, 400, 'OVERPAYMENT');
          }
        }

        const payment = await tx.supplyPayment.create({
          data: {
            closureId,
            companyId: rec.companyId,
            companyName: rec.companyName,
            direction: input.direction,
            amount,
            paidAt: paidDay,
            reference: (input.reference || '').trim() || undefined,
            idempotencyKey: key,
            status: 'Completed',
            createdBy: createdBy || undefined,
            notes: input.notes || undefined,
          },
        });
        const after = await this.balanceTx(tx, closureId);
        return { payment: payment as unknown as Record<string, unknown>, balance: after };
      });
    } catch (err) {
      if (err instanceof AppError) throw err;
      const code = (err as { code?: string }).code;
      if (code === 'P2002') {
        throw new AppError('هذه الدفعة مسجلة من قبل بنفس مفتاح عدم التكرار — لا يمكن تكرارها', 409, 'DUPLICATE_PAYMENT');
      }
      throw err;
    }
  }

  private async balanceTx(tx: Prisma.TransactionClient, closureId: string): Promise<ClosureBalance> {
    const rec = await tx.companyClosure.findUniqueOrThrow({ where: { id: closureId } });
    const [payments, supplies] = await Promise.all([
      tx.supplyPayment.findMany({ where: { closureId, status: 'Completed' } }),
      tx.companySupply.findMany({ where: { closureId, status: 'Completed' } }),
    ]);
    let paidToCompany = 0;
    let paidFromCompany = 0;
    for (const p of payments) {
      if (p.direction === 'TO_COMPANY') paidToCompany = round2(paidToCompany + p.amount);
      else if (p.direction === 'FROM_COMPANY') paidFromCompany = round2(paidFromCompany + p.amount);
    }
    const paidViaSupplies = round2(supplies.reduce((s, r) => s + r.amountReceived, 0));
    return {
      closureId,
      companyNet: rec.companyNet,
      paidToCompany,
      paidFromCompany,
      paidViaSupplies,
      remaining: round2(rec.companyNet - paidToCompany + paidFromCompany - paidViaSupplies),
      paymentCount: payments.length,
    };
  }

  /** إبطال صريح مدقق — يُخرج الدفعة من الأرصدة المشتقة ويبقيها كدليل. */
  async void(id: string, reason: string, actor?: string): Promise<{ payment: Record<string, unknown>; balance: ClosureBalance }> {
    const why = reason.trim();
    if (why.length < 2) throw new AppError('سبب الإبطال مطلوب', 400, 'VALIDATION_ERROR');
    const rec = await prisma.supplyPayment.findUnique({ where: { id } });
    if (!rec) throw new AppError('سجل الدفعة غير موجود', 404, 'PAYMENT_NOT_FOUND');
    if (rec.status !== 'Completed') {
      throw new AppError('هذه الدفعة ملغاة بالفعل — لا يمكن إلغاؤها مرتين', 400, 'INVALID_STATE');
    }
    const updated = await prisma.supplyPayment.update({
      where: { id },
      data: { status: 'Void', voidedBy: actor || undefined, voidedAt: new Date(), voidReason: why },
    });
    const balance = await this.balance(rec.closureId);
    return { payment: updated as unknown as Record<string, unknown>, balance };
  }

  async list(filter: { closureId?: string; companyId?: string; companyName?: string; status?: string; take?: number }): Promise<Record<string, unknown>[]> {
    const rows = await prisma.supplyPayment.findMany({
      where: {
        ...(filter.closureId ? { closureId: filter.closureId } : {}),
        ...(filter.companyId ? { companyId: filter.companyId } : {}),
        ...(filter.companyName ? { companyName: filter.companyName } : {}),
        ...(filter.status ? { status: filter.status } : {}),
      },
      orderBy: { paidAt: 'desc' },
      take: Math.min(Math.max(filter.take || 200, 1), 1000),
    });
    return rows as unknown as Record<string, unknown>[];
  }
}

export const supplyPaymentService = new SupplyPaymentService();
