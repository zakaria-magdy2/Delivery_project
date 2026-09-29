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
    const data = schemas.companyCreate.parse(req.body) as { name: string; code?: string; phone?: string; commission?: number; notes?: string };
    const company = await companyService.create(data);
    auditFromReq(req, 'CREATE', 'company', company.id, { name: company.name });
    res.status(201).json({ success: true, data: company, message: 'تم إنشاء الشركة بنجاح' });
  });
  
  updateCompany = asyncHandler(async (req: Request, res: Response) => {
    const { id } = schemas.idParam.parse(req.params);
    const data = schemas.companyUpdate.parse(req.body);
    const company = await companyService.update(id, data);
    auditFromReq(req, 'UPDATE', 'company', id, { name: company.name });
    res.json({ success: true, data: company, message: 'تم تحديث الشركة بنجاح' });
  });
  
  deleteCompany = asyncHandler(async (req: Request, res: Response) => {
    const { id } = schemas.idParam.parse(req.params);
    await companyService.delete(id);
    auditFromReq(req, 'DELETE', 'company', id);
    res.json({ success: true, message: 'تم حذف الشركة بنجاح' });
  });
}

export const companyController = new CompanyController();