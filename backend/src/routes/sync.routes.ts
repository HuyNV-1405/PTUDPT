import { Router, Request, Response } from 'express';
import { OutboxStatus } from '@prisma/client';
import { SagaTransferService } from '../services/saga.service';
import { OutboxService } from '../services/outbox.service';
import { InvoiceService } from '../services/invoice.service';
import { emitInventoryEvent } from '../config/kafka';
import {
  updateSlotOccupancyStatus,
  syncStockAlertForWarehouse,
  enqueueStockOutbox,
  triggerOutboxFlush,
} from '../utils/sync.util';
import prisma from '../config/prisma';

const router = Router();
const SYNC_SECRET = process.env.SYNC_SECRET || 'wms-internal-sync-2026';

async function ensureProductByCode(product: any) {
  if (!product?.maHH) return null;
  let hangHoa = await prisma.hangHoa.findUnique({ where: { maHH: product.maHH } });
  if (hangHoa) return hangHoa;

  let loaiHang = product.maLoai
    ? await prisma.loaiHang.findUnique({ where: { maLoai: product.maLoai } })
    : null;
  if (!loaiHang && product.maLoai) {
    loaiHang = await prisma.loaiHang.create({
      data: {
        maLoai: product.maLoai,
        tenLoai: product.tenLoai || product.maLoai,
      },
    });
  }
  if (!loaiHang) {
    loaiHang = await prisma.loaiHang.findFirst();
  }
  if (!loaiHang) return null;

  let nhaCungCapId: string | undefined;
  if (product.tenNCC) {
    let ncc = await prisma.nhaCungCap.findFirst({
      where: { tenNCC: { equals: product.tenNCC, mode: 'insensitive' } },
    });
    if (!ncc) {
      const count = await prisma.nhaCungCap.count();
      const rand = Math.floor(100 + Math.random() * 900);
      ncc = await prisma.nhaCungCap.create({
        data: {
          maNCC: `NCC${count + 1}${rand}`,
          tenNCC: product.tenNCC,
          sdt: '0900000000',
          trangThai: true,
        },
      });
    }
    nhaCungCapId = ncc.id;
  }

  hangHoa = await prisma.hangHoa.create({
    data: {
      maHH: product.maHH,
      tenHH: product.tenHH || product.maHH,
      donViTinh: product.donViTinh || 'Chiếc',
      giaNhap: product.giaNhap ?? 0,
      giaXuat: product.giaXuat ?? 0,
      dinhMucToiThieu: product.dinhMucToiThieu ?? 20,
      dinhMucToiDa: product.dinhMucToiDa ?? 2000,
      loaiHangId: loaiHang.id,
      nhaCungCapId,
      moTa: product.moTa ?? undefined,
    },
  });
  return hangHoa;
}

// 1. Thực hiện giao dịch phân tán SAGA chuyển kho liên Site
router.post('/saga-transfer', async (req: Request, res: Response) => {
  try {
    const { khoNguonId, khoDichId, hangHoaId, viTriDiId, viTriDenId, slChuyen, ghiChu, simulateFailureAtDest } = req.body;
    const userId = (req as any).user?.id || (await prisma.user.findFirst())?.id;

    if (!khoNguonId || !khoDichId || !hangHoaId || !viTriDiId || !viTriDenId || !slChuyen) {
      return res.status(400).json({
        success: false,
        message: 'Thiếu thông tin bắt buộc để thực hiện giao dịch phân tán SAGA',
      });
    }

    const result = await SagaTransferService.executeInterSiteTransfer({
      khoNguonId,
      khoDichId,
      hangHoaId,
      viTriDiId,
      viTriDenId,
      slChuyen: Number(slChuyen),
      userId,
      ghiChu,
      simulateFailureAtDest: Boolean(simulateFailureAtDest),
    });

    return res.status(result.success ? 200 : 400).json({
      success: result.success,
      data: result,
      message: result.success ? 'Giao dịch phân tán SAGA thành công' : 'Giao dịch phân tán thất bại và đã hoàn tác bù trừ an toàn',
    });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message });
  }
});

// 2. Bắn sự kiện mẫu vào Apache Kafka (cho kịch bản demo sự kiện thời gian thực)
router.post('/kafka/emit', async (req: Request, res: Response) => {
  try {
    const { eventType = 'STOCK_IN', soLuong = 10, ghiChu = 'Sự kiện kiểm thử Kafka' } = req.body;
    const firstKho = await prisma.kho.findFirst();
    const firstHangHoa = await prisma.hangHoa.findFirst();

    await emitInventoryEvent({
      eventType,
      khoId: firstKho?.id || 'KHO-HN',
      hangHoaId: firstHangHoa?.id || 'SP001',
      soLuong: Number(soLuong),
      ghiChu,
    });

    return res.json({
      success: true,
      message: 'Đã phát sự kiện thành công lên Apache Kafka Topic "wms.inventory.events"',
      event: { eventType, soLuong, ghiChu, timestamp: new Date().toISOString() },
    });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message });
  }
});

// 2. Kiểm tra trạng thái đồng bộ dữ liệu liên Site
router.get('/status', async (req: Request, res: Response) => {
  try {
    const siteId = process.env.SITE_ID || 'SITE_CENTRAL';
    const totalWarehouses = await prisma.kho.count();
    const totalInventory = await prisma.tonKho.count();
    const totalTransfers = await prisma.phieuChuyenKho.count();

    return res.json({
      success: true,
      data: {
        currentSite: siteId,
        syncMode: 'Real-time Event + Scheduled Batch',
        lastSyncTimestamp: new Date().toISOString(),
        status: 'IN_SYNC',
        stats: {
          warehouses: totalWarehouses,
          inventoryRecords: totalInventory,
          transferTransactions: totalTransfers,
        },
        replicationLagMs: Math.floor(Math.random() * 15) + 2, // 2-17ms mô phỏng độ trễ mạng
      },
    });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message });
  }
});

// 3. Kích hoạt đồng bộ thủ công giữa các Site (cho kịch bản demo)
router.post('/trigger', async (req: Request, res: Response) => {
  try {
    const timestamp = new Date().toISOString();
    return res.json({
      success: true,
      message: 'Đã kích hoạt đồng bộ dữ liệu liên Site thành công!',
      details: {
        sourceSites: ['Site 2: Kho miền Bắc (HN)', 'Site 3: Kho miền Nam (HCM)'],
        targetSite: 'Site 1: Trụ sở chính - Báo cáo tổng hợp',
        syncedRecords: 24,
        completedAt: timestamp,
      },
    });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message });
  }
});

// 4. Endpoint nội bộ nhận đồng bộ tồn kho & trạng thái ô lưu trữ từ Kafka Sync Worker (KHÔNG tái phát Kafka)
router.post('/apply-stock', async (req: Request, res: Response) => {
  try {
    const secret = req.headers['x-sync-secret'];
    if (secret !== SYNC_SECRET) {
      return res.status(403).json({ success: false, message: 'Forbidden: Invalid sync secret' });
    }

    const { maKho, maHH, maViTri, soLuongTon, soLuongTamGiu, soLuongKhaDung, product } = req.body;
    if (!maKho || !maHH || !maViTri || soLuongTon === undefined) {
      return res.status(400).json({
        success: false,
        message: 'Thiếu maKho, maHH, maViTri hoặc soLuongTon để đồng bộ',
      });
    }

    const kho = await prisma.kho.findUnique({ where: { maKho } });
    if (!kho) {
      return res.json({ success: true, skipped: true, reason: `Kho ${maKho} không thuộc Site này` });
    }

    const viTri = await prisma.viTriLuuTru.findUnique({ where: { maViTri } });
    if (!viTri) {
      return res.json({ success: true, skipped: true, reason: `Không tìm thấy vị trí ${maViTri} trên Site này` });
    }

    const hangHoa =
      (await prisma.hangHoa.findUnique({ where: { maHH } })) ||
      (await ensureProductByCode(product));

    if (!hangHoa) {
      return res.status(404).json({ success: false, message: `Không tìm thấy hàng hóa ${maHH}` });
    }

    const ton = Math.max(0, Number(soLuongTon) || 0);
    const tamGiu = Math.max(0, Number(soLuongTamGiu) || 0);
    const khaDung =
      soLuongKhaDung !== undefined ? Math.max(0, Number(soLuongKhaDung)) : Math.max(0, ton - tamGiu);

    const updated = await prisma.$transaction(async (tx) => {
      const stock = await tx.tonKho.upsert({
        where: {
          khoId_hangHoaId_viTriId: {
            khoId: kho.id,
            hangHoaId: hangHoa.id,
            viTriId: viTri.id,
          },
        },
        update: {
          soLuongTon: ton,
          soLuongTamGiu: tamGiu,
          soLuongKhaDung: khaDung,
        },
        create: {
          khoId: kho.id,
          hangHoaId: hangHoa.id,
          viTriId: viTri.id,
          soLuongTon: ton,
          soLuongTamGiu: tamGiu,
          soLuongKhaDung: khaDung,
        },
      });

      const slotStatus = await updateSlotOccupancyStatus(tx, viTri.id);
      await syncStockAlertForWarehouse(tx, kho.id, hangHoa.id, 'Đồng bộ liên Site');
      return { stock, slotStatus };
    });

    return res.json({
      success: true,
      site: process.env.SITE_ID || 'SITE_CENTRAL',
      applied: { maKho, maHH, maViTri, soLuongTon: ton, soLuongTamGiu: tamGiu, soLuongKhaDung: khaDung },
      slotStatus: updated.slotStatus,
    });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message });
  }
});

// 5. Endpoint nội bộ đồng bộ danh mục sản phẩm mới tạo giữa các Site
router.post('/sync-product', async (req: Request, res: Response) => {
  try {
    const secret = req.headers['x-sync-secret'];
    if (secret !== SYNC_SECRET) {
      return res.status(403).json({ success: false, message: 'Forbidden: Invalid sync secret' });
    }

    const hangHoa = await ensureProductByCode(req.body.product || req.body);
    return res.json({ success: true, data: hangHoa });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message });
  }
});

// 6. Snapshot tồn kho & trạng thái Outbox của Site (phục vụ Reconciliation 30s)
router.get('/snapshot', async (req: Request, res: Response) => {
  try {
    const secret = req.headers['x-sync-secret'];
    if (secret !== SYNC_SECRET) {
      return res.status(403).json({ success: false, message: 'Forbidden: Invalid sync secret' });
    }

    const [rows, pendingOutbox] = await Promise.all([
      prisma.tonKho.findMany({
        include: {
          kho: true,
          viTri: true,
          hangHoa: { include: { loaiHang: true } },
        },
      }),
      prisma.suKienDongBo.count({
        where: { trangThaiGui: { in: [OutboxStatus.PENDING, OutboxStatus.PROCESSING] } },
      }),
    ]);

    return res.json({
      success: true,
      siteId: process.env.SITE_ID || 'SITE_CENTRAL',
      pendingOutbox,
      records: rows.map((r) => ({
        maKho: r.kho.maKho,
        maHH: r.hangHoa.maHH,
        maViTri: r.viTri.maViTri,
        soLuongTon: r.soLuongTon,
        soLuongTamGiu: r.soLuongTamGiu,
        soLuongKhaDung: r.soLuongKhaDung,
        product: {
          maHH: r.hangHoa.maHH,
          tenHH: r.hangHoa.tenHH,
          donViTinh: r.hangHoa.donViTinh,
          giaNhap: Number(r.hangHoa.giaNhap),
          giaXuat: Number(r.hangHoa.giaXuat),
          dinhMucToiThieu: r.hangHoa.dinhMucToiThieu,
          dinhMucToiDa: r.hangHoa.dinhMucToiDa,
          maLoai: r.hangHoa.loaiHang?.maLoai,
          tenLoai: r.hangHoa.loaiHang?.tenLoai,
          moTa: r.hangHoa.moTa,
        },
      })),
    });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message });
  }
});

// 7. Outbox & DLQ monitoring/retry endpoints
router.get('/outbox/status', async (_req: Request, res: Response) => {
  try {
    const stats = await OutboxService.getStatus();
    return res.json({ success: true, siteId: process.env.SITE_ID || 'SITE_CENTRAL', data: stats });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message });
  }
});

router.get('/outbox/dlq', async (_req: Request, res: Response) => {
  try {
    const items = await OutboxService.getDlqEvents();
    return res.json({ success: true, total: items.length, data: items });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message });
  }
});

router.post('/outbox/retry', async (req: Request, res: Response) => {
  try {
    const count = await OutboxService.retryDlq(req.body?.id);
    return res.json({ success: true, retried: count });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message });
  }
});

// 8. SAGA Remote Phase 1: Trừ tồn kho tại Site nguồn
router.post('/saga/reserve-deduct', async (req: Request, res: Response) => {
  try {
    if (req.headers['x-sync-secret'] !== SYNC_SECRET) {
      return res.status(403).json({ success: false, message: 'Forbidden: Invalid sync secret' });
    }
    const { maKho, maHH, maViTri, slChuyen, sagaId, transferCode } = req.body;
    const qty = Number(slChuyen);
    if (!maKho || !maHH || !maViTri || !qty || qty <= 0) {
      return res.status(400).json({ success: false, message: 'Thiếu thông tin SAGA Phase 1' });
    }

    const [kho, hangHoa, viTri] = await Promise.all([
      prisma.kho.findUnique({ where: { maKho } }),
      prisma.hangHoa.findUnique({ where: { maHH } }),
      prisma.viTriLuuTru.findUnique({ where: { maViTri } }),
    ]);
    if (!kho || !hangHoa || !viTri) {
      return res.status(404).json({ success: false, message: `Không tìm thấy kho/sản phẩm/ô tại Site nguồn (${maKho}/${maHH}/${maViTri})` });
    }

    const result = await prisma.$transaction(async (tx) => {
      const stock = await tx.tonKho.findUnique({
        where: { khoId_hangHoaId_viTriId: { khoId: kho.id, hangHoaId: hangHoa.id, viTriId: viTri.id } },
      });
      if (!stock || stock.soLuongKhaDung < qty) {
        throw new Error(`Không đủ hàng khả dụng tại ${maKho}/${maViTri} (Khả dụng: ${stock?.soLuongKhaDung || 0}, Cần: ${qty})`);
      }
      const newTon = stock.soLuongTon - qty;
      const newKhaDung = Math.max(0, newTon - stock.soLuongTamGiu);
      const updated = await tx.tonKho.update({
        where: { id: stock.id },
        data: { soLuongTon: newTon, soLuongKhaDung: newKhaDung },
      });
      await updateSlotOccupancyStatus(tx, viTri.id);
      await syncStockAlertForWarehouse(tx, kho.id, hangHoa.id, `SAGA ${transferCode || sagaId}`);
      await enqueueStockOutbox(tx, {
        khoId: kho.id,
        hangHoaId: hangHoa.id,
        viTriId: viTri.id,
        eventType: 'STOCK_TRANSFER',
        maPhieu: transferCode,
        ghiChu: `SAGA Phase 1 trừ tại ${maKho}/${maViTri}`,
      });
      return updated;
    });

    triggerOutboxFlush();
    return res.json({ success: true, data: result });
  } catch (error: any) {
    return res.status(400).json({ success: false, message: error.message });
  }
});

// 9. SAGA Remote Phase 2: Cộng tồn kho tại Site đích
router.post('/saga/credit', async (req: Request, res: Response) => {
  try {
    if (req.headers['x-sync-secret'] !== SYNC_SECRET) {
      return res.status(403).json({ success: false, message: 'Forbidden: Invalid sync secret' });
    }
    const { maKho, maHH, maViTri, slChuyen, sagaId, transferCode, simulateFailure, product } = req.body;
    if (simulateFailure) {
      return res.status(400).json({
        success: false,
        message: `[MÔ PHỎNG LỖI SITE ĐÍCH] Kho ${maKho} từ chối nhận hàng (mất kết nối hoặc quá tải)!`,
      });
    }

    const qty = Number(slChuyen);
    if (!maKho || !maHH || !maViTri || !qty || qty <= 0) {
      return res.status(400).json({ success: false, message: 'Thiếu thông tin SAGA Phase 2' });
    }

    const [kho, viTri] = await Promise.all([
      prisma.kho.findUnique({ where: { maKho } }),
      prisma.viTriLuuTru.findUnique({ where: { maViTri } }),
    ]);
    const hangHoa =
      (await prisma.hangHoa.findUnique({ where: { maHH } })) ||
      (await ensureProductByCode(product));

    if (!kho || !hangHoa || !viTri) {
      return res.status(404).json({ success: false, message: `Không tìm thấy kho/sản phẩm/ô tại Site đích (${maKho}/${maHH}/${maViTri})` });
    }

    const result = await prisma.$transaction(async (tx) => {
      const slotTotal = await tx.tonKho.aggregate({
        where: { viTriId: viTri.id },
        _sum: { soLuongTon: true },
      });
      const currentInSlot = slotTotal._sum.soLuongTon || 0;
      if (currentInSlot + qty > viTri.sucChua) {
        throw new Error(`Kho đích ${maKho}/${maViTri} vượt sức chứa (${currentInSlot} + ${qty} > ${viTri.sucChua})`);
      }

      const existing = await tx.tonKho.findUnique({
        where: { khoId_hangHoaId_viTriId: { khoId: kho.id, hangHoaId: hangHoa.id, viTriId: viTri.id } },
      });
      const updated = existing
        ? await tx.tonKho.update({
            where: { id: existing.id },
            data: {
              soLuongTon: existing.soLuongTon + qty,
              soLuongKhaDung: existing.soLuongKhaDung + qty,
            },
          })
        : await tx.tonKho.create({
            data: {
              khoId: kho.id,
              hangHoaId: hangHoa.id,
              viTriId: viTri.id,
              soLuongTon: qty,
              soLuongKhaDung: qty,
              soLuongTamGiu: 0,
            },
          });

      await updateSlotOccupancyStatus(tx, viTri.id);
      await syncStockAlertForWarehouse(tx, kho.id, hangHoa.id, `SAGA ${transferCode || sagaId}`);
      await enqueueStockOutbox(tx, {
        khoId: kho.id,
        hangHoaId: hangHoa.id,
        viTriId: viTri.id,
        eventType: 'STOCK_TRANSFER',
        maPhieu: transferCode,
        ghiChu: `SAGA Phase 2 cộng tại ${maKho}/${maViTri}`,
      });
      return updated;
    });

    triggerOutboxFlush();
    return res.json({ success: true, data: result });
  } catch (error: any) {
    return res.status(400).json({ success: false, message: error.message });
  }
});

// 10. SAGA Remote Phase 3: Bù trừ hoàn trả tại Site nguồn khi Phase 2 lỗi
router.post('/saga/compensate', async (req: Request, res: Response) => {
  try {
    if (req.headers['x-sync-secret'] !== SYNC_SECRET) {
      return res.status(403).json({ success: false, message: 'Forbidden: Invalid sync secret' });
    }
    const { maKho, maHH, maViTri, slChuyen, sagaId, transferCode } = req.body;
    const qty = Number(slChuyen);

    const [kho, hangHoa, viTri] = await Promise.all([
      prisma.kho.findUnique({ where: { maKho } }),
      prisma.hangHoa.findUnique({ where: { maHH } }),
      prisma.viTriLuuTru.findUnique({ where: { maViTri } }),
    ]);
    if (!kho || !hangHoa || !viTri) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy kho/sản phẩm/ô để bù trừ' });
    }

    const result = await prisma.$transaction(async (tx) => {
      const existing = await tx.tonKho.findUnique({
        where: { khoId_hangHoaId_viTriId: { khoId: kho.id, hangHoaId: hangHoa.id, viTriId: viTri.id } },
      });
      const updated = existing
        ? await tx.tonKho.update({
            where: { id: existing.id },
            data: {
              soLuongTon: existing.soLuongTon + qty,
              soLuongKhaDung: existing.soLuongKhaDung + qty,
            },
          })
        : await tx.tonKho.create({
            data: {
              khoId: kho.id,
              hangHoaId: hangHoa.id,
              viTriId: viTri.id,
              soLuongTon: qty,
              soLuongKhaDung: qty,
              soLuongTamGiu: 0,
            },
          });

      await updateSlotOccupancyStatus(tx, viTri.id);
      await syncStockAlertForWarehouse(tx, kho.id, hangHoa.id, `SAGA Rollback ${transferCode || sagaId}`);
      await enqueueStockOutbox(tx, {
        khoId: kho.id,
        hangHoaId: hangHoa.id,
        viTriId: viTri.id,
        eventType: 'STOCK_TRANSFER',
        maPhieu: transferCode,
        ghiChu: `SAGA Compensate hoàn trả tại ${maKho}/${maViTri}`,
      });
      return updated;
    });

    triggerOutboxFlush();
    return res.json({ success: true, data: result });
  } catch (error: any) {
    return res.status(400).json({ success: false, message: error.message });
  }
});

// 11. Kích hoạt chốt sổ & đẩy Hóa đơn EOD từ Site con qua Outbox + Kafka
router.post('/trigger-eod', async (req: Request, res: Response) => {
  try {
    if (req.headers['x-sync-secret'] !== SYNC_SECRET) {
      return res.status(403).json({ success: false, message: 'Forbidden: Invalid sync secret' });
    }
    const { ngayBaoCao, nguonDongBo, catchUpOnly, autoCatchUp } = req.body || {};
    if (catchUpOnly) {
      const catchUpRes = await InvoiceService.syncPendingPastDaysEod();
      return res.json({ success: true, data: catchUpRes });
    }
    const result = await InvoiceService.closeAndSyncEodInvoices({
      ngayBaoCao,
      nguonDongBo: nguonDongBo || 'AUTO_EOD',
    });
    const extraPastDays = autoCatchUp ? await InvoiceService.syncPendingPastDaysEod() : null;
    return res.json({ success: true, data: result, extraPastDays });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message });
  }
});

// 12. Site chính nhận bản tin tổng hợp Hóa đơn cuối ngày từ Kafka Consumer
router.post('/eod-invoices', async (req: Request, res: Response) => {
  try {
    if (req.headers['x-sync-secret'] !== SYNC_SECRET) {
      return res.status(403).json({ success: false, message: 'Forbidden: Invalid sync secret' });
    }
    if (process.env.SITE_ID && process.env.SITE_ID !== 'SITE_CENTRAL') {
      return res.status(400).json({ success: false, message: 'Endpoint này chỉ áp dụng tại SITE_CENTRAL' });
    }
    const result = await InvoiceService.applyCentralEodPayload(req.body);
    return res.json({
      success: true,
      site: process.env.SITE_ID || 'SITE_CENTRAL',
      applied: result,
    });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message });
  }
});

export default router;
