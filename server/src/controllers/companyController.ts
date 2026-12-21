import { Request, Response } from 'express';
import { companyService } from '../services/companyService';
import { schemas } from '../middleware/validation';
import { asyncHandler } from '../middleware/errorHandler';
import { auditFromReq } from '../services/auditService';

export class CompanyController {
  getCompanies = asyncHandler(async (req: Request, res: Response) => {
    const pagination = schemas.pagination.parse(req.query) as { page: number; limit: number };
    const result = await companyService.findMany(req.query.search as string, pagination);
    res.json({ success: true, ...result });
  });
  
  getAllCompanies = asyncHandler(async (req: Request, res: Response) => {
    const companies = await companyService.findAll();
    res.json({ success: true, data: companies });
  });
  
  getCompanyById = asyncHandler(async (req: Request, res: Response) => {
    const { id } = schemas.idParam.parse(req.params);
    const company = await companyService.findById(id);
    if (!company) {
      return res.status(404).json({ success: false, error: 'الشركة غير موجودة' });
    }
    res.json({ success: true, data: company });
  });
  
  createCompany = asyncHandler(async (req: Request, res: Response) => {
    const data = schemas.companyCreate.parse(req.body);
    const company = await companyService.create({
      name: data.name,
      code: data.code ?? undefined,
      phone: data.phone ?? undefined,
      commission: data.commission,
      notes: data.notes ?? undefined,
    });
    auditFromReq(req, 'CREATE', 'company', company.id, { name: company.name });
    res.status(201).json({ success: true, data: company, message: 'تم إنشاء الشركة بنجاح' });
  });
  
  updateCompany = asyncHandler(async (req: Request, res: Response) => {
    const { id } = schemas.idParam.parse(req.params);
    const data = schemas.companyUpdate.parse(req.body);
    const { commissionReason, ...companyData } = data;
    const company = await companyService.update(
      id,
      {
        name: companyData.name,
        code: companyData.code === undefined ? undefined : companyData.code,
        phone: companyData.phone === undefined ? undefined : companyData.phone,
        commission: companyData.commission,
        notes: companyData.notes === undefined ? undefined : companyData.notes,
      },
      req.user?.name,
      commissionReason
    );
    auditFromReq(req, 'UPDATE', 'company', id, { name: company.name });
    res.json({ success: true, data: company, message: 'تم تحديث الشركة بنجاح' });
  });

  // سجل العمولات الزمني — قراءة فقط، مرتب زمنيا (الأحدث أولا)
  commissionHistory = asyncHandler(async (req: Request, res: Response) => {
    const { id } = schemas.idParam.parse(req.params);
    const rows = await companyService.commissionHistory(id);
    res.json({ success: true, data: rows });
  });
  
  deleteCompany = asyncHandler(async (req: Request, res: Response) => {
    const { id } = schemas.idParam.parse(req.params);
    await companyService.delete(id);
    auditFromReq(req, 'DELETE', 'company', id);
    res.json({ success: true, message: 'تم حذف الشركة بنجاح' });
  });
}

export const companyController = new CompanyController();