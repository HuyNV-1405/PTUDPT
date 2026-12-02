import { Prisma, TrangThaiViTri, LoaiCanhBao, TrangThaiCanhBao, OutboxStatus } from '@prisma/client';
import prisma from '../config/prisma';
import { emitInventoryEvent, InventorySyncEventData } from '../config/kafka';
import { OutboxService } from '../services/outbox.service';
import { getCurrentTraceId } from '../middlewares/trace.middleware';

/**
 * Đồng bộ cảnh báo tồn kho (HET_HANG / DUOI_MUC_TOI_THIEU / VUOT_MUC_TOI_DA / DA_XU_LY)
 * cho cặp (khoId, hangHoaId) dựa trên tổng tồn thực tế tại kho đó.
 */
export async function syncStockAlertForWarehouse(
  tx: Prisma.TransactionClient,
  khoId: string,
  hangHoaId: string,
  contextNote?: string
): Promise<void> {
  const [hangHoa, kho, stockAgg, openAlerts] = await Promise.all([
    tx.hangHoa.findUnique({ where: { id: hangHoaId } }),
    tx.kho.findUnique({ where: { id: khoId } }),
    tx.tonKho.aggregate({
      where: { khoId, hangHoaId },
      _sum: { soLuongTon: true },
    }),
    tx.canhBaoTonKho.findMany({
      where: {
        khoId,
        hangHoaId,
        trangThai: TrangThaiCanhBao.CHUA_XU_LY,
      },
      orderBy: { ngayTao: 'desc' },
    }),
  ]);

  if (!hangHoa || !kho) return;

  const totalStock = stockAgg._sum.soLuongTon || 0;
  let targetType: LoaiCanhBao | null = null;
  let noiDung = '';

  if (totalStock === 0) {
    targetType = LoaiCanhBao.HET_HANG;
    noiDung = `Hàng hóa "${hangHoa.tenHH}" tại ${kho.tenKho} đã HẾT HÀNG (Tồn = 0)${contextNote ? ` (${contextNote})` : ''}`;
  } else if (totalStock < hangHoa.dinhMucToiThieu) {
    targetType = LoaiCanhBao.DUOI_MUC_TOI_THIEU;
    noiDung = `Hàng hóa "${hangHoa.tenHH}" tại ${kho.tenKho} chỉ còn ${totalStock} ${hangHoa.donViTinh}, dưới mức tối thiểu (${hangHoa.dinhMucToiThieu}). Cần nhập thêm hàng!`;
  } else if (totalStock > hangHoa.dinhMucToiDa) {
    targetType = LoaiCanhBao.VUOT_MUC_TOI_DA;
    noiDung = `Hàng hóa "${hangHoa.tenHH}" tại ${kho.tenKho} đang có ${totalStock} ${hangHoa.donViTinh}, vượt định mức tối đa (${hangHoa.dinhMucToiDa}).`;
  }

  if (targetType) {
    if (openAlerts.length > 0) {
      await tx.canhBaoTonKho.update({
        where: { id: openAlerts[0].id },
        data: {
          loaiCanhBao: targetType,
          mucTonHienTai: totalStock,
          mucTonToiThieu: hangHoa.dinhMucToiThieu,
          mucTonToiDa: hangHoa.dinhMucToiDa,
          noiDung,
        },
      });
    } else {
      await tx.canhBaoTonKho.create({
        data: {
          khoId,
          hangHoaId,
          loaiCanhBao: targetType,
          mucTonHienTai: totalStock,
          mucTonToiThieu: hangHoa.dinhMucToiThieu,
          mucTonToiDa: hangHoa.dinhMucToiDa,
          noiDung,
        },
      });
    }
  } else if (openAlerts.length > 0) {
    await tx.canhBaoTonKho.updateMany({
      where: {
        khoId,
        hangHoaId,
        trangThai: TrangThaiCanhBao.CHUA_XU_LY,
      },
      data: {
        trangThai: TrangThaiCanhBao.DA_XU_LY,
        ngayXuLy: new Date(),
      },
    });
  }
}

/**
 * Cập nhật trạng thái EMPTY / PARTIAL / FULL của ô lưu trữ dựa trên tổng tồn thực tế.
 */
export async function updateSlotOccupancyStatus(
  tx: Prisma.TransactionClient,
  viTriId: string
): Promise<TrangThaiViTri | null> {
  const viTri = await tx.viTriLuuTru.findUnique({ where: { id: viTriId } });
  if (!viTri) return null;

  const totalAgg = await tx.tonKho.aggregate({
    where: { viTriId },
    _sum: { soLuongTon: true },
  });
  const currentTotal = totalAgg._sum.soLuongTon || 0;

  let newStatus: TrangThaiViTri = TrangThaiViTri.PARTIAL;
  if (currentTotal === 0) {
    newStatus = TrangThaiViTri.EMPTY;
  } else if (currentTotal >= viTri.sucChua) {
    newStatus = TrangThaiViTri.FULL;
  }

  await tx.viTriLuuTru.update({
    where: { id: viTriId },
    data: { trangThai: newStatus },
  });

  return newStatus;
}

/**
 * Ghi sự kiện biến động tồn kho vào bảng Outbox (su_kien_dong_bo) TRONG CÙNG Transaction
 * với nghiệp vụ kho (Transactional Outbox Pattern - giải quyết Dual-Write).
 */
export async function enqueueStockOutbox(
  tx: Prisma.TransactionClient,
  params: {
    khoId: string;
    hangHoaId: string;
    viTriId: string;
    eventType: InventorySyncEventData['eventType'];
    maPhieu?: string;
    ghiChu?: string;
  }
): Promise<void> {
  const [kho, hangHoa, viTri, stock] = await Promise.all([
    tx.kho.findUnique({ where: { id: params.khoId } }),
    tx.hangHoa.findUnique({
      where: { id: params.hangHoaId },
      include: { loaiHang: true, nhaCungCap: true },
    }),
    tx.viTriLuuTru.findUnique({ where: { id: params.viTriId } }),
    tx.tonKho.findUnique({
      where: {
        khoId_hangHoaId_viTriId: {
          khoId: params.khoId,
          hangHoaId: params.hangHoaId,
          viTriId: params.viTriId,
        },
      },
    }),
  ]);

  if (!kho || !hangHoa || !viTri) return;

  const payload: InventorySyncEventData = {
    traceId: getCurrentTraceId(),
    eventType: params.eventType,
    khoId: params.khoId,
    hangHoaId: params.hangHoaId,
    viTriId: params.viTriId,
    soLuong: stock?.soLuongTon ?? 0,
    maKho: kho.maKho,
    maHH: hangHoa.maHH,
    maViTri: viTri.maViTri,
    soLuongTon: stock?.soLuongTon ?? 0,
    soLuongTamGiu: stock?.soLuongTamGiu ?? 0,
    soLuongKhaDung: stock?.soLuongKhaDung ?? 0,
    product: {
      maHH: hangHoa.maHH,
      tenHH: hangHoa.tenHH,
      donViTinh: hangHoa.donViTinh,
      giaNhap: Number(hangHoa.giaNhap),
      giaXuat: Number(hangHoa.giaXuat),
      dinhMucToiThieu: hangHoa.dinhMucToiThieu,
      dinhMucToiDa: hangHoa.dinhMucToiDa,
      maLoai: hangHoa.loaiHang?.maLoai,
      tenLoai: hangHoa.loaiHang?.tenLoai,
      tenNCC: hangHoa.nhaCungCap?.tenNCC,
      moTa: hangHoa.moTa,
    },
    maPhieu: params.maPhieu,
    ghiChu: params.ghiChu,
  };

  await tx.suKienDongBo.create({
    data: {
      maChiNhanh: kho.maKho,
      loaiSuKien: params.eventType,
      topic: 'wms.inventory.events',
      partitionKey: kho.maKho,
      payload: payload as any,
      trangThaiGui: OutboxStatus.PENDING,
    },
  });
}

/**
 * Ghi sự kiện tạo sản phẩm mới vào bảng Outbox trong cùng Transaction.
 */
export async function enqueueProductOutbox(
  tx: Prisma.TransactionClient,
  hangHoaId: string
): Promise<void> {
  const hangHoa = await tx.hangHoa.findUnique({
    where: { id: hangHoaId },
    include: { loaiHang: true, nhaCungCap: true },
  });
  if (!hangHoa) return;

  const payload: InventorySyncEventData = {
    traceId: getCurrentTraceId(),
    eventType: 'PRODUCT_CREATED',
    khoId: 'MASTER_DATA',
    hangHoaId: hangHoa.id,
    soLuong: 0,
    maHH: hangHoa.maHH,
    product: {
      maHH: hangHoa.maHH,
      tenHH: hangHoa.tenHH,
      donViTinh: hangHoa.donViTinh,
      giaNhap: Number(hangHoa.giaNhap),
      giaXuat: Number(hangHoa.giaXuat),
      dinhMucToiThieu: hangHoa.dinhMucToiThieu,
      dinhMucToiDa: hangHoa.dinhMucToiDa,
      maLoai: hangHoa.loaiHang?.maLoai,
      tenLoai: hangHoa.loaiHang?.tenLoai,
      tenNCC: hangHoa.nhaCungCap?.tenNCC,
      moTa: hangHoa.moTa,
    },
  };

  await tx.suKienDongBo.create({
    data: {
      maChiNhanh: process.env.SITE_ID || 'SITE_CENTRAL',
      loaiSuKien: 'PRODUCT_CREATED',
      topic: 'wms.inventory.events',
      partitionKey: hangHoa.maHH,
      payload: payload as any,
      trangThaiGui: OutboxStatus.PENDING,
    },
  });
}

export function triggerOutboxFlush(): void {
  void OutboxService.flush();
}

/**
 * Đọc snapshot mới nhất của một bản ghi tồn kho theo (khoId, hangHoaId, viTriId)
 * và phát sự kiện đồng bộ qua Kafka theo mã nghiệp vụ (maKho, maHH, maViTri).
 */
export async function emitStockSnapshot(params: {
  khoId: string;
  hangHoaId: string;
  viTriId: string;
  eventType: InventorySyncEventData['eventType'];
  maPhieu?: string;
  ghiChu?: string;
}): Promise<void> {
  try {
    const [kho, hangHoa, viTri, stock] = await Promise.all([
      prisma.kho.findUnique({ where: { id: params.khoId } }),
      prisma.hangHoa.findUnique({
        where: { id: params.hangHoaId },
        include: { loaiHang: true, nhaCungCap: true },
      }),
      prisma.viTriLuuTru.findUnique({ where: { id: params.viTriId } }),
      prisma.tonKho.findUnique({
        where: {
          khoId_hangHoaId_viTriId: {
            khoId: params.khoId,
            hangHoaId: params.hangHoaId,
            viTriId: params.viTriId,
          },
        },
      }),
    ]);

    if (!kho || !hangHoa || !viTri) return;

    await emitInventoryEvent({
      eventType: params.eventType,
      khoId: params.khoId,
      hangHoaId: params.hangHoaId,
      viTriId: params.viTriId,
      soLuong: stock?.soLuongTon ?? 0,
      maKho: kho.maKho,
      maHH: hangHoa.maHH,
      maViTri: viTri.maViTri,
      soLuongTon: stock?.soLuongTon ?? 0,
      soLuongTamGiu: stock?.soLuongTamGiu ?? 0,
      soLuongKhaDung: stock?.soLuongKhaDung ?? 0,
      product: {
        maHH: hangHoa.maHH,
        tenHH: hangHoa.tenHH,
        donViTinh: hangHoa.donViTinh,
        giaNhap: Number(hangHoa.giaNhap),
        giaXuat: Number(hangHoa.giaXuat),
        dinhMucToiThieu: hangHoa.dinhMucToiThieu,
        dinhMucToiDa: hangHoa.dinhMucToiDa,
        maLoai: hangHoa.loaiHang?.maLoai,
        tenLoai: hangHoa.loaiHang?.tenLoai,
        tenNCC: hangHoa.nhaCungCap?.tenNCC,
        moTa: hangHoa.moTa,
      },
      maPhieu: params.maPhieu,
      ghiChu: params.ghiChu,
    });
  } catch (err: any) {
    console.warn(`⚠️ [SYNC-UTIL] Không thể phát snapshot tồn kho: ${err.message}`);
  }
}

/**
 * Phát sự kiện đồng bộ khi tạo mới mặt hàng để các Site khác tự đồng bộ danh mục.
 */
export async function emitProductCreatedSync(hangHoaId: string): Promise<void> {
  try {
    const hangHoa = await prisma.hangHoa.findUnique({
      where: { id: hangHoaId },
      include: { loaiHang: true, nhaCungCap: true },
    });
    if (!hangHoa) return;

    await emitInventoryEvent({
      eventType: 'PRODUCT_CREATED',
      khoId: 'MASTER_DATA',
      hangHoaId: hangHoa.id,
      soLuong: 0,
      maHH: hangHoa.maHH,
      product: {
        maHH: hangHoa.maHH,
        tenHH: hangHoa.tenHH,
        donViTinh: hangHoa.donViTinh,
        giaNhap: Number(hangHoa.giaNhap),
        giaXuat: Number(hangHoa.giaXuat),
        dinhMucToiThieu: hangHoa.dinhMucToiThieu,
        dinhMucToiDa: hangHoa.dinhMucToiDa,
        maLoai: hangHoa.loaiHang?.maLoai,
        tenLoai: hangHoa.loaiHang?.tenLoai,
        tenNCC: hangHoa.nhaCungCap?.tenNCC,
        moTa: hangHoa.moTa,
      },
    });
  } catch (err: any) {
    console.warn(`⚠️ [SYNC-UTIL] Không thể phát đồng bộ sản phẩm mới: ${err.message}`);
  }
}
