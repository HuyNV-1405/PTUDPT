import { Request, Response } from 'express';
import { InvoiceService } from '../services/invoice.service';
import { sendSuccess, sendError } from '../utils/response.util';
import { getUserBranchCode } from '../utils/branch-scope.util';

export class InvoiceController {
  static async list(req: Request, res: Response) {
    try {
      const { ngayHoaDon, loaiHoaDon, maKho, search } = req.query as Record<string, string | undefined>;
      const data = await InvoiceService.getInvoicesDashboard({
        ngayHoaDon,
        loaiHoaDon,
        maKho,
        search,
        userBranchCode: getUserBranchCode(req.user),
      });
      return sendSuccess(res, data, 'Lấy dữ liệu hóa đơn thành công');
    } catch (error: any) {
      return sendError(res, error.message || 'Lỗi tải dữ liệu hóa đơn', error.statusCode || 500);
    }
  }

  static async syncEod(req: Request, res: Response) {
    try {
      const { ngayBaoCao } = req.body || {};
      const userId = req.user?.id;
      const result = await InvoiceService.closeAndSyncEodInvoices({
        ngayBaoCao,
        nguonDongBo: 'MANUAL_SYNC',
        userId,
        userBranchCode: getUserBranchCode(req.user),
      });
      return sendSuccess(res, result, 'Chốt & đồng bộ hóa đơn cuối ngày qua Kafka thành công');
    } catch (error: any) {
      return sendError(res, error.message || 'Lỗi chốt và đồng bộ hóa đơn cuối ngày', error.statusCode || 500);
    }
  }

  static async exportCsv(req: Request, res: Response) {
    try {
      const { mode, ngayHoaDon, loaiHoaDon, maKho, search } = req.query as Record<string, string | undefined>;
      const { filename, content } = await InvoiceService.buildCsvExport({
        mode,
        ngayHoaDon,
        loaiHoaDon,
        maKho,
        search,
        userBranchCode: getUserBranchCode(req.user),
      });

      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
      return res.status(200).send(content);
    } catch (error: any) {
      return sendError(res, error.message || 'Lỗi xuất file CSV', error.statusCode || 500);
    }
  }
}
