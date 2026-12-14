import { LoaiHoaDon, Prisma, TrangThaiPhieu } from '@prisma/client';
import prisma from '../config/prisma';
import { getCurrentTraceId } from '../middlewares/trace.middleware';
import { OutboxService } from './outbox.service';

type DbClient = Prisma.TransactionClient | typeof prisma;

const SYNC_SERVICE_URL = process.env.SYNC_SERVICE_URL || 'http://wms_sync_service:5055';
const SYNC_SECRET = process.env.SYNC_SECRET || 'wms-internal-sync-2026';

export function getVnDateString(dateInput: Date | string = new Date()): string {
  const d = typeof dateInput === 'string' ? new Date(dateInput) : dateInput;
  if (Number.isNaN(d.getTime())) {
    return getVnDateString(new Date());
  }
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Ho_Chi_Minh',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(d);
}

export function getSiteId(): string {
  return process.env.SITE_ID || 'SITE_CENTRAL';
}

export function getBranchWarehouseCode(siteId = getSiteId()): string | null {
  if (siteId === 'SITE_HN') return 'KHO-HN';
  if (siteId === 'SITE_HCM') return 'KHO-HCM';
  return null;
}

export function buildInvoiceCode(loai: LoaiHoaDon, maKho: string, maPhieuGoc: string): string {
  const prefix = loai === LoaiHoaDon.NHAP_KHO ? 'HDN' : 'HDX';
  const shortSite = maKho.replace(/^KHO-/i, '').toUpperCase() || 'SITE';
  return `${prefix}-${shortSite}-${maPhieuGoc}`;
}

function escapeCsvCell(value: unknown): string {
  const raw = value === null || value === undefined ? '' : String(value);
  const safe = raw.replace(/"/g, '""');
  return `"${safe}"`;
}

function formatDateTimeVn(value?: Date | string | null): string {
  if (!value) return '';
  const d = typeof value === 'string' ? new Date(value) : value;
  if (Number.isNaN(d.getTime())) return '';
  return new Intl.DateTimeFormat('vi-VN', {
    timeZone: 'Asia/Ho_Chi_Minh',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).format(d);
}

export class InvoiceService {
  /**
   * Upsert an toàn theo (phieuGocId, maKho) — tự động tránh trùng maPhieuGoc giữa Site Chính và Site Con.
   */
  private static async upsertSafeHoaDon(
    db: DbClient,
    params: {
      maHD: string;
      loaiHoaDon: LoaiHoaDon;
      maPhieuGoc: string;
      phieuGocId: string;
      maKho: string;
      tenKho: string;
      ngayHoaDon: string;
      ngayDuyet: Date;
      doiTac: string;
      nguoiLapTen: string;
      nguoiDuyetTen: string;
      soMatHang: number;
      tongSoLuong: number;
      tongTien: any;
      chiTietItems: any;
      ghiChu?: string | null;
      daDongBo?: boolean;
      ngayDongBo?: Date | null;
      originTag?: string;
    }
  ) {
    const existingByDoc = await db.hoaDon.findFirst({
      where: { phieuGocId: params.phieuGocId, maKho: params.maKho },
    });

    if (existingByDoc) {
      return db.hoaDon.update({
        where: { id: existingByDoc.id },
        data: {
          tenKho: params.tenKho,
          ngayHoaDon: params.ngayHoaDon,
          ngayDuyet: params.ngayDuyet,
          doiTac: params.doiTac,
          nguoiLapTen: params.nguoiLapTen,
          nguoiDuyetTen: params.nguoiDuyetTen,
          soMatHang: params.soMatHang,
          tongSoLuong: params.tongSoLuong,
          tongTien: params.tongTien,
          chiTietItems: params.chiTietItems,
          ghiChu: params.ghiChu || null,
          ...(params.daDongBo !== undefined ? { daDongBo: params.daDongBo } : {}),
          ...(params.ngayDongBo !== undefined ? { ngayDongBo: params.ngayDongBo } : {}),
        },
      });
    }

    let candidateMaPhieu = params.maPhieuGoc;
    let candidateMaHD = params.maHD;
    const conflict = await db.hoaDon.findUnique({
      where: {
        maKho_maPhieuGoc: {
          maKho: params.maKho,
          maPhieuGoc: candidateMaPhieu,
        },
      },
    });
    if (conflict) {
      const tag = params.originTag || 'CTR';
      candidateMaPhieu = `${params.maPhieuGoc}-${tag}`;
      candidateMaHD = `${params.maHD}-${tag}`;
    }

    return db.hoaDon.create({
      data: {
        maHD: candidateMaHD,
        loaiHoaDon: params.loaiHoaDon,
        maPhieuGoc: candidateMaPhieu,
        phieuGocId: params.phieuGocId,
        maKho: params.maKho,
        tenKho: params.tenKho,
        ngayHoaDon: params.ngayHoaDon,
        ngayDuyet: params.ngayDuyet,
        doiTac: params.doiTac,
        nguoiLapTen: params.nguoiLapTen,
        nguoiDuyetTen: params.nguoiDuyetTen,
        soMatHang: params.soMatHang,
        tongSoLuong: params.tongSoLuong,
        tongTien: params.tongTien,
        chiTietItems: params.chiTietItems,
        ghiChu: params.ghiChu || null,
        daDongBo: params.daDongBo ?? false,
        ngayDongBo: params.ngayDongBo ?? null,
      },
    });
  }

  /**
   * Tính lại tổng hợp ngày trên Site Chính từ toàn bộ bảng HoaDon (gồm cả đơn từ Kafka EOD + đơn duyệt trực tiếp tại Site Chính).
   */
  private static async recomputeCentralDailySummary(
    db: DbClient,
    maKho: string,
    ngayBaoCao: string,
    options?: {
      tenKho?: string;
      nguonDongBo?: string;
      traceId?: string;
      forceUpdateSource?: boolean;
    }
  ) {
    const [dayInvoices, existingSummary, khoRow] = await Promise.all([
      db.hoaDon.findMany({
        where: { maKho, ngayHoaDon: ngayBaoCao },
      }),
      db.baoCaoHoaDonNgay.findUnique({
        where: { maKho_ngayBaoCao: { maKho, ngayBaoCao } },
      }),
      db.kho.findUnique({ where: { maKho }, select: { tenKho: true } }),
    ]);

    let soHoaDonNhap = 0;
    let tongTienNhap = 0;
    let soHoaDonXuat = 0;
    let tongTienXuat = 0;

    for (const inv of dayInvoices) {
      const amount = Number(inv.tongTien);
      if (inv.loaiHoaDon === LoaiHoaDon.NHAP_KHO) {
        soHoaDonNhap++;
        tongTienNhap += amount;
      } else {
        soHoaDonXuat++;
        tongTienXuat += amount;
      }
    }

    const summary = {
      soHoaDonNhap,
      tongTienNhap,
      soHoaDonXuat,
      tongTienXuat,
      chenhLechThuChi: tongTienXuat - tongTienNhap,
      tongSoHoaDon: dayInvoices.length,
    };

    const resolvedTenKho =
      options?.tenKho || existingSummary?.tenKho || khoRow?.tenKho || dayInvoices[0]?.tenKho || maKho;
    const resolvedSource = options?.forceUpdateSource
      ? options.nguonDongBo || existingSummary?.nguonDongBo || 'KAFKA_EOD'
      : existingSummary?.nguonDongBo || options?.nguonDongBo || 'CENTRAL_DIRECT';
    const now = new Date();

    return db.baoCaoHoaDonNgay.upsert({
      where: { maKho_ngayBaoCao: { maKho, ngayBaoCao } },
      update: {
        tenKho: resolvedTenKho,
        ...summary,
        nguonDongBo: resolvedSource,
        trangThaiDongBo: 'DA_DONG_BO_CENTRAL',
        traceId: options?.traceId ?? existingSummary?.traceId ?? null,
        lanDongBoCuoi: now,
      },
      create: {
        ngayBaoCao,
        maKho,
        tenKho: resolvedTenKho,
        ...summary,
        nguonDongBo: resolvedSource,
        trangThaiDongBo: 'DA_DONG_BO_CENTRAL',
        traceId: options?.traceId || null,
        lanDongBoCuoi: now,
      },
    });
  }

  /**
   * Tạo hoặc cập nhật Hóa đơn cục bộ khi Phiếu Nhập Kho được phê duyệt.
   * Ở Site con: chờ chốt EOD qua Kafka. Ở Site chính: ghi nhận trực tiếp & cập nhật tổng hợp ngày.
   */
  static async upsertInvoiceFromReceipt(db: DbClient, receiptId: string) {
    const receipt = await db.phieuNhapKho.findUnique({
      where: { id: receiptId },
      include: {
        kho: true,
        nhaCungCap: true,
        nguoiLap: { select: { hoTen: true, username: true } },
        nguoiDuyet: { select: { hoTen: true, username: true } },
        chiTiet: {
          include: {
            hangHoa: true,
            viTri: true,
          },
        },
      },
    });

    if (!receipt || receipt.trangThai !== TrangThaiPhieu.APPROVED) return null;

    const isCentral = getSiteId() === 'SITE_CENTRAL';
    const approvalDate = receipt.ngayDuyet || receipt.ngayNhap || receipt.ngayTao;
    const ngayHoaDon = getVnDateString(approvalDate);
    const maHD = buildInvoiceCode(LoaiHoaDon.NHAP_KHO, receipt.kho.maKho, receipt.maPN);
    const chiTietItems = receipt.chiTiet.map((item) => ({
      maHH: item.hangHoa.maHH,
      tenHH: item.hangHoa.tenHH,
      donViTinh: item.hangHoa.donViTinh,
      maViTri: item.viTri.maViTri,
      soLuong: item.slThucNhap,
      donGia: Number(item.donGiaNhap),
      thanhTien: Number(item.thanhTien),
    }));
    const tongSoLuong = receipt.chiTiet.reduce((sum, item) => sum + item.slThucNhap, 0);

    const saved = await this.upsertSafeHoaDon(db, {
      maHD,
      loaiHoaDon: LoaiHoaDon.NHAP_KHO,
      maPhieuGoc: receipt.maPN,
      phieuGocId: receipt.id,
      maKho: receipt.kho.maKho,
      tenKho: receipt.kho.tenKho,
      ngayHoaDon,
      ngayDuyet: approvalDate,
      doiTac: receipt.nhaCungCap.tenNCC,
      nguoiLapTen: receipt.nguoiLap.hoTen,
      nguoiDuyetTen: receipt.nguoiDuyet?.hoTen || receipt.nguoiLap.hoTen,
      soMatHang: receipt.chiTiet.length,
      tongSoLuong,
      tongTien: receipt.tongTien,
      chiTietItems,
      ghiChu: receipt.ghiChu,
      daDongBo: isCentral ? true : undefined,
      ngayDongBo: isCentral ? approvalDate : undefined,
      originTag: isCentral ? 'CTR' : undefined,
    });

    if (isCentral) {
      await this.recomputeCentralDailySummary(db, receipt.kho.maKho, ngayHoaDon, {
        tenKho: receipt.kho.tenKho,
        nguonDongBo: 'CENTRAL_DIRECT',
      });
    }

    return saved;
  }

  /**
   * Tạo hoặc cập nhật Hóa đơn cục bộ khi Phiếu Xuất Kho được phê duyệt.
   */
  static async upsertInvoiceFromDispatch(db: DbClient, dispatchId: string) {
    const dispatch = await db.phieuXuatKho.findUnique({
      where: { id: dispatchId },
      include: {
        kho: true,
        khachHang: true,
        nguoiLap: { select: { hoTen: true, username: true } },
        nguoiDuyet: { select: { hoTen: true, username: true } },
        chiTiet: {
          include: {
            hangHoa: true,
            viTri: true,
          },
        },
      },
    });

    if (!dispatch || dispatch.trangThai !== TrangThaiPhieu.APPROVED) return null;

    const isCentral = getSiteId() === 'SITE_CENTRAL';
    const approvalDate = dispatch.ngayDuyet || dispatch.ngayXuat || dispatch.ngayTao;
    const ngayHoaDon = getVnDateString(approvalDate);
    const maHD = buildInvoiceCode(LoaiHoaDon.XUAT_KHO, dispatch.kho.maKho, dispatch.maPX);
    const chiTietItems = dispatch.chiTiet.map((item) => ({
      maHH: item.hangHoa.maHH,
      tenHH: item.hangHoa.tenHH,
      donViTinh: item.hangHoa.donViTinh,
      maViTri: item.viTri.maViTri,
      soLuong: item.slThucXuat,
      donGia: Number(item.donGiaXuat),
      thanhTien: Number(item.thanhTien),
    }));
    const tongSoLuong = dispatch.chiTiet.reduce((sum, item) => sum + item.slThucXuat, 0);

    const saved = await this.upsertSafeHoaDon(db, {
      maHD,
      loaiHoaDon: LoaiHoaDon.XUAT_KHO,
      maPhieuGoc: dispatch.maPX,
      phieuGocId: dispatch.id,
      maKho: dispatch.kho.maKho,
      tenKho: dispatch.kho.tenKho,
      ngayHoaDon,
      ngayDuyet: approvalDate,
      doiTac: dispatch.khachHang.tenKH,
      nguoiLapTen: dispatch.nguoiLap.hoTen,
      nguoiDuyetTen: dispatch.nguoiDuyet?.hoTen || dispatch.nguoiLap.hoTen,
      soMatHang: dispatch.chiTiet.length,
      tongSoLuong,
      tongTien: dispatch.tongTien,
      chiTietItems,
      ghiChu: dispatch.ghiChu || dispatch.lyDoXuat,
      daDongBo: isCentral ? true : undefined,
      ngayDongBo: isCentral ? approvalDate : undefined,
      originTag: isCentral ? 'CTR' : undefined,
    });

    if (isCentral) {
      await this.recomputeCentralDailySummary(db, dispatch.kho.maKho, ngayHoaDon, {
        tenKho: dispatch.kho.tenKho,
        nguonDongBo: 'CENTRAL_DIRECT',
      });
    }

    return saved;
  }

  /**
   * Đảm bảo mọi phiếu nhập/xuất đã APPROVED tại DB của Site hiện tại (gồm cả đơn duyệt tại Site Chính) đều có bản ghi Hóa đơn.
   */
  static async syncLocalInvoicesFromApprovedDocs() {
    const siteId = getSiteId();
    const branchKhoCode = getBranchWarehouseCode(siteId);
    const khoFilter = branchKhoCode ? { kho: { maKho: branchKhoCode } } : {};

    const [approvedReceipts, approvedDispatches, existingInvoices] = await Promise.all([
      prisma.phieuNhapKho.findMany({
        where: { trangThai: TrangThaiPhieu.APPROVED, ...khoFilter },
        select: { id: true },
      }),
      prisma.phieuXuatKho.findMany({
        where: { trangThai: TrangThaiPhieu.APPROVED, ...khoFilter },
        select: { id: true },
      }),
      prisma.hoaDon.findMany({
        where: branchKhoCode ? { maKho: branchKhoCode } : undefined,
        select: { phieuGocId: true },
      }),
    ]);

    const existingDocIds = new Set(existingInvoices.map((inv) => inv.phieuGocId));

    for (const r of approvedReceipts) {
      if (!existingDocIds.has(r.id)) {
        await this.upsertInvoiceFromReceipt(prisma, r.id);
      }
    }

    for (const d of approvedDispatches) {
      if (!existingDocIds.has(d.id)) {
        await this.upsertInvoiceFromDispatch(prisma, d.id);
      }
    }
  }

  /**
   * Lấy danh sách Hóa đơn + Tổng hợp theo ngày cho UI.
   */
  static async getInvoicesDashboard(query: {
    ngayHoaDon?: string;
    loaiHoaDon?: string;
    maKho?: string;
    search?: string;
    userBranchCode?: string | null;
  }) {
    const siteId = getSiteId();
    const userBranch = query.userBranchCode || null;
    const isCentral = siteId === 'SITE_CENTRAL' && !userBranch;
    const branchKho = userBranch || getBranchWarehouseCode(siteId);

    if (!isCentral && branchKho && query.maKho && query.maKho !== 'ALL' && query.maKho !== branchKho) {
      const err = new Error('Bạn không có quyền truy cập hóa đơn của chi nhánh khác') as Error & { statusCode: number };
      err.statusCode = 403;
      throw err;
    }

    await this.syncLocalInvoicesFromApprovedDocs();

    const effectiveDate = query.ngayHoaDon && query.ngayHoaDon !== 'ALL' ? query.ngayHoaDon : undefined;
    const effectiveKho = isCentral
      ? query.maKho && query.maKho !== 'ALL'
        ? query.maKho
        : undefined
      : branchKho || undefined;

    const where: Prisma.HoaDonWhereInput = {};
    if (effectiveKho) where.maKho = effectiveKho;
    if (effectiveDate) where.ngayHoaDon = effectiveDate;
    if (query.loaiHoaDon === 'NHAP_KHO' || query.loaiHoaDon === 'XUAT_KHO') {
      where.loaiHoaDon = query.loaiHoaDon;
    }
    if (query.search && query.search.trim()) {
      const kw = query.search.trim();
      where.OR = [
        { maHD: { contains: kw, mode: 'insensitive' } },
        { maPhieuGoc: { contains: kw, mode: 'insensitive' } },
        { doiTac: { contains: kw, mode: 'insensitive' } },
      ];
    }

    const summaryWhere: Prisma.BaoCaoHoaDonNgayWhereInput = {};
    if (effectiveKho) summaryWhere.maKho = effectiveKho;
    if (effectiveDate) summaryWhere.ngayBaoCao = effectiveDate;

    const [invoices, dailySummaries] = await Promise.all([
      prisma.hoaDon.findMany({
        where,
        orderBy: [{ ngayDuyet: 'desc' }, { maHD: 'desc' }],
      }),
      prisma.baoCaoHoaDonNgay.findMany({
        where: summaryWhere,
        orderBy: [{ ngayBaoCao: 'desc' }, { maKho: 'asc' }],
      }),
    ]);

    let soHoaDonNhap = 0;
    let tongTienNhap = 0;
    let soHoaDonXuat = 0;
    let tongTienXuat = 0;
    let chuaDongBoCount = 0;

    for (const inv of invoices) {
      const amount = Number(inv.tongTien);
      if (inv.loaiHoaDon === LoaiHoaDon.NHAP_KHO) {
        soHoaDonNhap++;
        tongTienNhap += amount;
      } else {
        soHoaDonXuat++;
        tongTienXuat += amount;
      }
      if (!inv.daDongBo) chuaDongBoCount++;
    }

    return {
      siteId,
      isCentral,
      defaultDate: getVnDateString(),
      invoices: invoices.map((inv) => ({
        ...inv,
        tongTien: Number(inv.tongTien),
      })),
      dailySummaries: dailySummaries.map((s) => ({
        ...s,
        tongTienNhap: Number(s.tongTienNhap),
        tongTienXuat: Number(s.tongTienXuat),
        chenhLechThuChi: Number(s.chenhLechThuChi),
      })),
      overview: {
        tongSoHoaDon: invoices.length,
        soHoaDonNhap,
        tongTienNhap,
        soHoaDonXuat,
        tongTienXuat,
        chenhLechThuChi: tongTienXuat - tongTienNhap,
        chuaDongBoCount,
      },
    };
  }

  /**
   * Chốt sổ Hóa đơn trong ngày và đẩy sang Kafka topic wms.invoice.eod qua Outbox.
   * - Nếu gọi ở Site con (HN/HCM): Chốt ngày đang chọn ở site đó, ghi Outbox và flush lên Kafka.
   * - Nếu gọi ở Site chính: Yêu cầu Sync Service kích hoạt EOD trên cả HN & HCM.
   */
  static async closeAndSyncEodInvoices(params: {
    ngayBaoCao?: string;
    nguonDongBo?: 'AUTO_EOD' | 'MANUAL_SYNC';
    userId?: string;
    userBranchCode?: string | null;
  }) {
    const siteId = getSiteId();
    const userBranch = params.userBranchCode || null;
    const targetDate =
      params.ngayBaoCao && /^\d{4}-\d{2}-\d{2}$/.test(params.ngayBaoCao)
        ? params.ngayBaoCao
        : getVnDateString();
    const nguonDongBo = params.nguonDongBo || 'MANUAL_SYNC';

    // Nếu Admin bấm ở Site Chính -> điều phối qua sync_service để HN & HCM cùng chốt sổ qua Kafka
    if (siteId === 'SITE_CENTRAL' && !userBranch) {
      const response = await fetch(`${SYNC_SERVICE_URL}/sync/eod-now`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-sync-secret': SYNC_SECRET,
        },
        body: JSON.stringify({ ngayBaoCao: targetDate, nguonDongBo }),
        signal: AbortSignal.timeout(15000),
      });
      const respJson = (await response.json().catch(() => ({}))) as Record<string, any>;
      if (!response.ok) {
        throw new Error(respJson?.message || `Lỗi gọi Sync Service EOD (HTTP ${response.status})`);
      }
      return {
        mode: 'CENTRAL_ORCHESTRATED',
        ngayBaoCao: targetDate,
        ...respJson,
      };
    }

    // Thực thi chốt sổ tại Site con (HN / HCM) hoặc theo chi nhánh người dùng
    await this.syncLocalInvoicesFromApprovedDocs();

    const maKho = userBranch || getBranchWarehouseCode(siteId);
    const kho = maKho
      ? await prisma.kho.findUnique({ where: { maKho } })
      : await prisma.kho.findFirst();

    if (!kho) {
      throw new Error(`Không tìm thấy thông tin kho cho Site ${siteId}`);
    }

    const invoices = await prisma.hoaDon.findMany({
      where: {
        maKho: kho.maKho,
        ngayHoaDon: targetDate,
      },
      orderBy: { ngayDuyet: 'asc' },
    });

    let soHoaDonNhap = 0;
    let tongTienNhap = 0;
    let soHoaDonXuat = 0;
    let tongTienXuat = 0;

    for (const inv of invoices) {
      const amount = Number(inv.tongTien);
      if (inv.loaiHoaDon === LoaiHoaDon.NHAP_KHO) {
        soHoaDonNhap++;
        tongTienNhap += amount;
      } else {
        soHoaDonXuat++;
        tongTienXuat += amount;
      }
    }

    const summary = {
      soHoaDonNhap,
      tongTienNhap,
      soHoaDonXuat,
      tongTienXuat,
      chenhLechThuChi: tongTienXuat - tongTienNhap,
      tongSoHoaDon: invoices.length,
    };

    const traceId = getCurrentTraceId();
    const now = new Date();

    const serializedInvoices = invoices.map((inv) => ({
      maHD: inv.maHD,
      loaiHoaDon: inv.loaiHoaDon,
      maPhieuGoc: inv.maPhieuGoc,
      phieuGocId: inv.phieuGocId,
      maKho: inv.maKho,
      tenKho: inv.tenKho,
      ngayHoaDon: inv.ngayHoaDon,
      ngayDuyet: inv.ngayDuyet.toISOString(),
      doiTac: inv.doiTac,
      nguoiLapTen: inv.nguoiLapTen,
      nguoiDuyetTen: inv.nguoiDuyetTen,
      soMatHang: inv.soMatHang,
      tongSoLuong: inv.tongSoLuong,
      tongTien: Number(inv.tongTien),
      chiTietItems: inv.chiTietItems,
      ghiChu: inv.ghiChu,
    }));

    const outboxEvent = await prisma.$transaction(async (tx) => {
      await tx.baoCaoHoaDonNgay.upsert({
        where: {
          maKho_ngayBaoCao: {
            maKho: kho.maKho,
            ngayBaoCao: targetDate,
          },
        },
        update: {
          tenKho: kho.tenKho,
          ...summary,
          nguonDongBo,
          trangThaiDongBo: 'DA_CHOT',
          traceId: traceId || null,
          lanDongBoCuoi: now,
        },
        create: {
          ngayBaoCao: targetDate,
          maKho: kho.maKho,
          tenKho: kho.tenKho,
          ...summary,
          nguonDongBo,
          trangThaiDongBo: 'DA_CHOT',
          traceId: traceId || null,
          lanDongBoCuoi: now,
        },
      });

      if (invoices.length > 0) {
        await tx.hoaDon.updateMany({
          where: {
            maKho: kho.maKho,
            ngayHoaDon: targetDate,
          },
          data: {
            daDongBo: true,
            ngayDongBo: now,
          },
        });
      }

      const outbox = await tx.suKienDongBo.create({
        data: {
          maChiNhanh: kho.maKho,
          loaiSuKien: 'EOD_INVOICE_SUMMARY',
          topic: 'wms.invoice.eod',
          partitionKey: `${kho.maKho}:${targetDate}`,
          payload: {
            eventType: 'EOD_INVOICE_SUMMARY',
            sourceSite: siteId,
            ...(traceId ? { traceId } : {}),
            ngayBaoCao: targetDate,
            maKho: kho.maKho,
            tenKho: kho.tenKho,
            nguonDongBo,
            summary,
            invoices: serializedInvoices,
          },
        },
      });

      await tx.lichSuThaoTac.create({
        data: {
          nguoiDungId: params.userId || null,
          loaiThaoTac: 'CHOT_HOA_DON_EOD',
          doiTuong: 'BaoCaoHoaDonNgay',
          doiTuongId: outbox.id,
          noiDung: `Chốt sổ & đẩy Kafka EOD Hóa đơn ngày ${targetDate} cho ${kho.maKho} (${summary.tongSoHoaDon} hóa đơn: ${summary.soHoaDonNhap} nhập / ${summary.soHoaDonXuat} xuất)`,
        },
      });

      return outbox;
    });

    const flushRes = await OutboxService.flush();

    return {
      mode: 'BRANCH_EOD_SYNCED',
      siteId,
      maKho: kho.maKho,
      tenKho: kho.tenKho,
      ngayBaoCao: targetDate,
      nguonDongBo,
      summary,
      outboxId: outboxEvent.id,
      outboxFlush: flushRes,
    };
  }

  /**
   * Tự động quét và đẩy bù toàn bộ các ngày quá khứ (< hôm nay giờ VN) có Hóa đơn chưa đồng bộ EOD.
   * Dùng cho lịch tự động 00:00 (giờ VN) hoặc khi khởi động lại hệ thống sau khi tắt máy qua đêm.
   */
  static async syncPendingPastDaysEod() {
    const siteId = getSiteId();
    if (siteId === 'SITE_CENTRAL') {
      return { skipped: true, reason: 'SITE_CENTRAL' };
    }

    await this.syncLocalInvoicesFromApprovedDocs();
    const maKho = getBranchWarehouseCode(siteId);
    const todayVn = getVnDateString();

    const unsyncedRows = await prisma.hoaDon.findMany({
      where: {
        ...(maKho ? { maKho } : {}),
        daDongBo: false,
        ngayHoaDon: { lt: todayVn },
      },
      select: { ngayHoaDon: true },
      distinct: ['ngayHoaDon'],
      orderBy: { ngayHoaDon: 'asc' },
    });

    const syncedDates = [];
    for (const row of unsyncedRows) {
      const res = await this.closeAndSyncEodInvoices({
        ngayBaoCao: row.ngayHoaDon,
        nguonDongBo: 'AUTO_EOD',
      });
      syncedDates.push(res);
    }

    return {
      siteId,
      todayVn,
      pastDaysSyncedCount: syncedDates.length,
      syncedDates,
    };
  }

  /**
   * Site chính tiếp nhận bản tin tổng hợp Hóa đơn cuối ngày từ Kafka (Idempotent upsert).
   */
  static async applyCentralEodPayload(payload: {
    ngayBaoCao: string;
    maKho: string;
    tenKho: string;
    nguonDongBo?: string;
    traceId?: string;
    summary: {
      soHoaDonNhap: number;
      tongTienNhap: number;
      soHoaDonXuat: number;
      tongTienXuat: number;
      chenhLechThuChi: number;
      tongSoHoaDon: number;
    };
    invoices?: any[];
  }) {
    const { ngayBaoCao, maKho, tenKho, summary, invoices = [], nguonDongBo = 'KAFKA_EOD', traceId } = payload;
    if (!ngayBaoCao || !maKho || !summary) {
      throw new Error('Thiếu thông tin ngayBaoCao, maKho hoặc summary từ Kafka EOD');
    }

    const now = new Date();

    const updatedSummary = await prisma.$transaction(async (tx) => {
      for (const inv of invoices) {
        await this.upsertSafeHoaDon(tx, {
          maHD: inv.maHD,
          loaiHoaDon: inv.loaiHoaDon,
          maPhieuGoc: inv.maPhieuGoc,
          phieuGocId: inv.phieuGocId,
          maKho: inv.maKho || maKho,
          tenKho: inv.tenKho || tenKho || maKho,
          ngayHoaDon: inv.ngayHoaDon || ngayBaoCao,
          ngayDuyet: new Date(inv.ngayDuyet),
          doiTac: inv.doiTac,
          nguoiLapTen: inv.nguoiLapTen,
          nguoiDuyetTen: inv.nguoiDuyetTen,
          soMatHang: Number(inv.soMatHang || 0),
          tongSoLuong: Number(inv.tongSoLuong || 0),
          tongTien: Number(inv.tongTien || 0),
          chiTietItems: inv.chiTietItems || [],
          ghiChu: inv.ghiChu || null,
          daDongBo: true,
          ngayDongBo: now,
          originTag: maKho.replace(/^KHO-/i, ''),
        });
      }

      // Tính lại tổng hợp ngày từ toàn bộ Hóa đơn của kho đó tại Central (gộp cả Kafka EOD + đơn duyệt tại Site Chính)
      return this.recomputeCentralDailySummary(tx, maKho, ngayBaoCao, {
        tenKho: tenKho || maKho,
        nguonDongBo,
        traceId,
        forceUpdateSource: true,
      });
    });

    return {
      maKho,
      ngayBaoCao,
      invoicesApplied: invoices.length,
      summary: {
        soHoaDonNhap: updatedSummary.soHoaDonNhap,
        tongTienNhap: Number(updatedSummary.tongTienNhap),
        soHoaDonXuat: updatedSummary.soHoaDonXuat,
        tongTienXuat: Number(updatedSummary.tongTienXuat),
        chenhLechThuChi: Number(updatedSummary.chenhLechThuChi),
        tongSoHoaDon: updatedSummary.tongSoHoaDon,
      },
    };
  }

  /**
   * Xuất CSV (UTF-8 BOM để mở Excel tiếng Việt chuẩn dấu)
   */
  static async buildCsvExport(query: {
    mode?: string;
    ngayHoaDon?: string;
    loaiHoaDon?: string;
    maKho?: string;
    search?: string;
    userBranchCode?: string | null;
  }): Promise<{ filename: string; content: string }> {
    const data = await this.getInvoicesDashboard(query);
    const dateSlug = query.ngayHoaDon && query.ngayHoaDon !== 'ALL' ? query.ngayHoaDon : 'all-dates';

    if (query.mode === 'daily-summary') {
      const headers = [
        'Ngày Báo Cáo',
        'Mã Kho',
        'Tên Kho',
        'Số HĐ Nhập',
        'Tổng Tiền Nhập (VNĐ)',
        'Số HĐ Xuất',
        'Tổng Tiền Xuất (VNĐ)',
        'Chênh Lệch Thu Chi (VNĐ)',
        'Tổng Số Hóa Đơn',
        'Nguồn Đồng Bộ',
        'Trạng Thái',
        'Lần Đồng Bộ Cuối',
      ];
      const rows = data.dailySummaries.map((s) =>
        [
          s.ngayBaoCao,
          s.maKho,
          s.tenKho,
          s.soHoaDonNhap,
          s.tongTienNhap,
          s.soHoaDonXuat,
          s.tongTienXuat,
          s.chenhLechThuChi,
          s.tongSoHoaDon,
          s.nguonDongBo,
          s.trangThaiDongBo,
          formatDateTimeVn(s.lanDongBoCuoi),
        ]
          .map(escapeCsvCell)
          .join(',')
      );

      return {
        filename: `tong_hop_hoa_don_theo_ngay_${dateSlug}.csv`,
        content: `\uFEFF${[headers.map(escapeCsvCell).join(','), ...rows].join('\r\n')}`,
      };
    }

    const headers = [
      'Mã Hóa Đơn',
      'Loại Hóa Đơn',
      'Mã Phiếu Gốc',
      'Mã Kho',
      'Tên Kho',
      'Ngày Hóa Đơn',
      'Thời Gian Duyệt',
      'Đối Tác (NCC / Khách Hàng)',
      'Người Lập',
      'Người Phê Duyệt',
      'Số Mặt Hàng',
      'Tổng Số Lượng',
      'Tổng Tiền (VNĐ)',
      'Trạng Thái Đồng Bộ EOD',
      'Chi Tiết Hàng Hóa',
    ];

    const rows = data.invoices.map((inv) => {
      const itemsSummary = Array.isArray(inv.chiTietItems)
        ? (inv.chiTietItems as any[])
            .map((i) => `${i.maHH} (${i.tenHH}) x${i.soLuong} @ ${Number(i.donGia).toLocaleString('vi-VN')}đ`)
            .join(' | ')
        : '';

      return [
        inv.maHD,
        inv.loaiHoaDon === LoaiHoaDon.NHAP_KHO ? 'Hóa đơn Nhập kho' : 'Hóa đơn Xuất kho',
        inv.maPhieuGoc,
        inv.maKho,
        inv.tenKho,
        inv.ngayHoaDon,
        formatDateTimeVn(inv.ngayDuyet),
        inv.doiTac,
        inv.nguoiLapTen,
        inv.nguoiDuyetTen,
        inv.soMatHang,
        inv.tongSoLuong,
        inv.tongTien,
        inv.daDongBo ? 'Đã chốt & đồng bộ' : 'Chờ chốt cuối ngày',
        itemsSummary,
      ]
        .map(escapeCsvCell)
        .join(',');
    });

    const typeSlug =
      query.loaiHoaDon === 'NHAP_KHO'
        ? 'nhap'
        : query.loaiHoaDon === 'XUAT_KHO'
        ? 'xuat'
        : 'tat_ca';

    return {
      filename: `hoa_don_${typeSlug}_${dateSlug}.csv`,
      content: `\uFEFF${[headers.map(escapeCsvCell).join(','), ...rows].join('\r\n')}`,
    };
  }
}
