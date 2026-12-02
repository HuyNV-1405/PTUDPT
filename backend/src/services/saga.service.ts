import prisma from '../config/prisma';
import { TrangThaiPhieu, LoaiChuyenKho, SagaStatus } from '@prisma/client';
import { randomUUID } from 'crypto';
import { generateTransferCode } from '../utils/code-generator.util';
import { emitTransferEvent } from '../config/kafka';
import { updateSlotOccupancyStatus, syncStockAlertForWarehouse } from '../utils/sync.util';
import { getCurrentTraceId } from '../middlewares/trace.middleware';

const SYNC_SECRET = process.env.SYNC_SECRET || 'wms-internal-sync-2026';

function getRemoteSiteUrlByKho(maKho: string): string | null {
  if (maKho === 'KHO-HN') return process.env.HN_LB_URL || 'http://lb_hn';
  if (maKho === 'KHO-HCM') return process.env.HCM_LB_URL || 'http://lb_hcm';
  return null;
}

async function callRemoteSagaEndpoint(baseUrl: string, path: string, body: any) {
  const traceId = getCurrentTraceId();
  const res = await fetch(`${baseUrl}/api/sync/saga/${path}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-sync-secret': SYNC_SECRET,
      ...(traceId ? { 'x-trace-id': traceId } : {}),
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(5000),
  });
  const data: any = await res.json().catch(() => ({}));
  if (!res.ok || !data.success) {
    throw new Error(data.message || `HTTP ${res.status} từ ${baseUrl}`);
  }
  return data.data;
}

export interface SagaTransferPayload {
  khoNguonId: string;
  khoDichId: string;
  hangHoaId: string;
  viTriDiId: string;
  viTriDenId: string;
  slChuyen: number;
  userId: string;
  ghiChu?: string;
  simulateFailureAtDest?: boolean;
}

export interface SagaStepLog {
  step: number;
  name: string;
  status: 'PENDING' | 'SUCCESS' | 'FAILED' | 'COMPENSATED';
  message: string;
  timestamp: string;
}

export class SagaTransferService {
  /**
   * Thực hiện giao dịch phân tán chuyển kho liên Site thật qua mô hình SAGA
   * (Coordinator gọi trực tiếp sang Load Balancer của Site nguồn & Site đích).
   */
  static async executeInterSiteTransfer(payload: SagaTransferPayload) {
    const logs: SagaStepLog[] = [];
    const maPC = await generateTransferCode();
    const sagaId = `SAGA-${randomUUID()}`;

    const addLog = (
      step: number,
      name: string,
      status: 'PENDING' | 'SUCCESS' | 'FAILED' | 'COMPENSATED',
      message: string
    ) => {
      logs.push({ step, name, status, message, timestamp: new Date().toISOString() });
    };

    const [khoNguon, khoDich, hangHoa, viTriDi, viTriDen] = await Promise.all([
      prisma.kho.findUnique({ where: { id: payload.khoNguonId } }),
      prisma.kho.findUnique({ where: { id: payload.khoDichId } }),
      prisma.hangHoa.findUnique({ where: { id: payload.hangHoaId }, include: { loaiHang: true } }),
      prisma.viTriLuuTru.findUnique({ where: { id: payload.viTriDiId } }),
      prisma.viTriLuuTru.findUnique({ where: { id: payload.viTriDenId } }),
    ]);

    if (!khoNguon || !khoDich || !hangHoa || !viTriDi || !viTriDen) {
      throw new Error('Thông tin kho, sản phẩm hoặc vị trí lưu trữ không hợp lệ');
    }

    const sourceUrl = getRemoteSiteUrlByKho(khoNguon.maKho);
    const destUrl = getRemoteSiteUrlByKho(khoDich.maKho);
    const isDistributedSites = Boolean(
      khoNguon.maKho !== khoDich.maKho && sourceUrl && destUrl && (process.env.SITE_ID || 'SITE_CENTRAL') === 'SITE_CENTRAL'
    );

    addLog(
      1,
      'Khởi tạo SAGA Coordinator',
      'SUCCESS',
      `Bắt đầu giao dịch ${sagaId} (${maPC}) từ ${khoNguon.maKho} → ${khoDich.maKho} (${isDistributedSites ? 'Gọi liên Site thật' : 'Cục bộ'})`
    );

    // Tạo bản ghi theo dõi phiếu chuyển trạng thái IN_PROGRESS
    const transfer = await prisma.phieuChuyenKho.create({
      data: {
        maPC,
        loaiChuyen: khoNguon.id === khoDich.id ? LoaiChuyenKho.NOI_BO_KHO : LoaiChuyenKho.LIEN_KHO,
        khoNguonId: payload.khoNguonId,
        khoDichId: payload.khoDichId,
        nguoiLapId: payload.userId,
        trangThai: TrangThaiPhieu.PENDING,
        sagaId,
        sagaStatus: SagaStatus.IN_PROGRESS,
        ghiChu: payload.ghiChu || 'Chuyển hàng liên Site qua SAGA',
        chiTiet: {
          create: [
            {
              hangHoaId: payload.hangHoaId,
              viTriDiId: payload.viTriDiId,
              viTriDenId: payload.viTriDenId,
              slChuyen: payload.slChuyen,
              ghiChu: payload.ghiChu,
            },
          ],
        },
      },
    });

    let sourceDeducted = false;

    try {
      // PHASE 1: Trừ kho tại Site Nguồn
      addLog(2, `Site Nguồn (${khoNguon.maKho}): Trừ tồn kho (Phase 1)`, 'PENDING', `Đang trừ ${payload.slChuyen} tại ${viTriDi.maViTri}`);

      if (isDistributedSites && sourceUrl) {
        await callRemoteSagaEndpoint(sourceUrl, 'reserve-deduct', {
          maKho: khoNguon.maKho,
          maHH: hangHoa.maHH,
          maViTri: viTriDi.maViTri,
          slChuyen: payload.slChuyen,
          sagaId,
          transferCode: maPC,
        });
      } else {
        await prisma.$transaction(async (tx) => {
          const sourceStock = await tx.tonKho.findUnique({
            where: { khoId_hangHoaId_viTriId: { khoId: khoNguon.id, hangHoaId: hangHoa.id, viTriId: viTriDi.id } },
          });
          if (!sourceStock || sourceStock.soLuongKhaDung < payload.slChuyen) {
            throw new Error(`Không đủ hàng khả dụng tại nguồn (Khả dụng: ${sourceStock?.soLuongKhaDung || 0}, Cần: ${payload.slChuyen})`);
          }
          const newTon = sourceStock.soLuongTon - payload.slChuyen;
          await tx.tonKho.update({
            where: { id: sourceStock.id },
            data: { soLuongTon: newTon, soLuongKhaDung: Math.max(0, newTon - sourceStock.soLuongTamGiu) },
          });
          await updateSlotOccupancyStatus(tx, viTriDi.id);
          await syncStockAlertForWarehouse(tx, khoNguon.id, hangHoa.id, `SAGA ${maPC}`);
        });
      }

      sourceDeducted = true;
      addLog(2, `Site Nguồn (${khoNguon.maKho}): Đã trừ kho thành công`, 'SUCCESS', `Đã trừ ${payload.slChuyen} ${hangHoa.donViTinh} khỏi ${viTriDi.maViTri}`);

      void emitTransferEvent({
        transferCode: maPC,
        khoNguonId: khoNguon.id,
        khoDichId: khoDich.id,
        status: 'IN_TRANSIT',
        phase: 'PHASE_1_SOURCE_DEDUCTED',
        items: [{ maHH: hangHoa.maHH, slChuyen: payload.slChuyen }],
      });
    } catch (err: any) {
      addLog(2, `Site Nguồn (${khoNguon.maKho}): Thất bại Phase 1`, 'FAILED', err.message);
      await prisma.phieuChuyenKho.update({
        where: { id: transfer.id },
        data: { trangThai: TrangThaiPhieu.REJECTED, sagaStatus: SagaStatus.FAILED },
      });
      return { success: false, sagaId, sagaState: 'ABORTED_AT_SOURCE', error: err.message, logs };
    }

    try {
      // PHASE 2: Cộng kho tại Site Đích
      addLog(3, `Site Đích (${khoDich.maKho}): Cộng tồn kho (Phase 2)`, 'PENDING', `Đang nhập ${payload.slChuyen} vào ${viTriDen.maViTri}`);

      if (isDistributedSites && destUrl) {
        await callRemoteSagaEndpoint(destUrl, 'credit', {
          maKho: khoDich.maKho,
          maHH: hangHoa.maHH,
          maViTri: viTriDen.maViTri,
          slChuyen: payload.slChuyen,
          sagaId,
          transferCode: maPC,
          simulateFailure: Boolean(payload.simulateFailureAtDest),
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
          },
        });

        // Đồng bộ ngay bản ghi tổng hợp trên Central (cùng thời điểm commit Phase 2)
        await prisma.$transaction(async (tx) => {
          const srcStock = await tx.tonKho.findUnique({
            where: { khoId_hangHoaId_viTriId: { khoId: khoNguon.id, hangHoaId: hangHoa.id, viTriId: viTriDi.id } },
          });
          if (srcStock) {
            const newTon = Math.max(0, srcStock.soLuongTon - payload.slChuyen);
            await tx.tonKho.update({
              where: { id: srcStock.id },
              data: { soLuongTon: newTon, soLuongKhaDung: Math.max(0, newTon - srcStock.soLuongTamGiu) },
            });
          }
          const dstStock = await tx.tonKho.findUnique({
            where: { khoId_hangHoaId_viTriId: { khoId: khoDich.id, hangHoaId: hangHoa.id, viTriId: viTriDen.id } },
          });
          if (dstStock) {
            await tx.tonKho.update({
              where: { id: dstStock.id },
              data: {
                soLuongTon: dstStock.soLuongTon + payload.slChuyen,
                soLuongKhaDung: dstStock.soLuongKhaDung + payload.slChuyen,
              },
            });
          } else {
            await tx.tonKho.create({
              data: {
                khoId: khoDich.id,
                hangHoaId: hangHoa.id,
                viTriId: viTriDen.id,
                soLuongTon: payload.slChuyen,
                soLuongKhaDung: payload.slChuyen,
                soLuongTamGiu: 0,
              },
            });
          }
          await updateSlotOccupancyStatus(tx, viTriDi.id);
          await updateSlotOccupancyStatus(tx, viTriDen.id);
          await syncStockAlertForWarehouse(tx, khoNguon.id, hangHoa.id, `SAGA ${maPC}`);
          await syncStockAlertForWarehouse(tx, khoDich.id, hangHoa.id, `SAGA ${maPC}`);
          await tx.phieuChuyenKho.update({
            where: { id: transfer.id },
            data: { trangThai: TrangThaiPhieu.APPROVED, nguoiDuyetId: payload.userId, ngayDuyet: new Date(), sagaStatus: SagaStatus.COMMITTED },
          });
        });
      } else {
        if (payload.simulateFailureAtDest) {
          throw new Error(`[MÔ PHỎNG LỖI SITE ĐÍCH] Kho đích ${khoDich.maKho} từ chối nhận hàng!`);
        }
        await prisma.$transaction(async (tx) => {
          const slotAgg = await tx.tonKho.aggregate({ where: { viTriId: viTriDen.id }, _sum: { soLuongTon: true } });
          const currentInSlot = slotAgg._sum.soLuongTon || 0;
          if (currentInSlot + payload.slChuyen > viTriDen.sucChua) {
            throw new Error(`Kho đích ${viTriDen.maViTri} không đủ sức chứa`);
          }
          const dstStock = await tx.tonKho.findUnique({
            where: { khoId_hangHoaId_viTriId: { khoId: khoDich.id, hangHoaId: hangHoa.id, viTriId: viTriDen.id } },
          });
          if (dstStock) {
            await tx.tonKho.update({
              where: { id: dstStock.id },
              data: {
                soLuongTon: dstStock.soLuongTon + payload.slChuyen,
                soLuongKhaDung: dstStock.soLuongKhaDung + payload.slChuyen,
              },
            });
          } else {
            await tx.tonKho.create({
              data: {
                khoId: khoDich.id,
                hangHoaId: hangHoa.id,
                viTriId: viTriDen.id,
                soLuongTon: payload.slChuyen,
                soLuongKhaDung: payload.slChuyen,
              },
            });
          }
          await updateSlotOccupancyStatus(tx, viTriDen.id);
          await syncStockAlertForWarehouse(tx, khoDich.id, hangHoa.id, `SAGA ${maPC}`);
          await tx.phieuChuyenKho.update({
            where: { id: transfer.id },
            data: { trangThai: TrangThaiPhieu.APPROVED, nguoiDuyetId: payload.userId, ngayDuyet: new Date(), sagaStatus: SagaStatus.COMMITTED },
          });
        });
      }

      addLog(3, `Site Đích (${khoDich.maKho}): Hoàn tất nhận hàng`, 'SUCCESS', `Đã cộng ${payload.slChuyen} vào ${viTriDen.maViTri}`);
      addLog(4, 'SAGA Coordinator: Giao dịch COMMITTED', 'SUCCESS', `Hoàn tất giao dịch phân tán ${sagaId}`);

      void emitTransferEvent({
        transferCode: maPC,
        khoNguonId: khoNguon.id,
        khoDichId: khoDich.id,
        status: 'COMMITTED',
        phase: 'PHASE_2_DESTINATION_COMMITTED',
        items: [{ maHH: hangHoa.maHH, slChuyen: payload.slChuyen }],
      });

      return { success: true, sagaId, sagaState: 'COMMITTED', transferCode: maPC, logs };
    } catch (err: any) {
      addLog(3, `Site Đích (${khoDich.maKho}): Thất bại Phase 2`, 'FAILED', err.message);
      addLog(4, `SAGA Compensation: Hoàn tác tại Site Nguồn (${khoNguon.maKho})`, 'PENDING', 'Đang kích hoạt giao dịch bù trừ...');

      await prisma.phieuChuyenKho.update({
        where: { id: transfer.id },
        data: { sagaStatus: SagaStatus.COMPENSATING },
      });

      if (sourceDeducted) {
        try {
          if (isDistributedSites && sourceUrl) {
            await callRemoteSagaEndpoint(sourceUrl, 'compensate', {
              maKho: khoNguon.maKho,
              maHH: hangHoa.maHH,
              maViTri: viTriDi.maViTri,
              slChuyen: payload.slChuyen,
              sagaId,
              transferCode: maPC,
            });
          } else {
            await prisma.$transaction(async (tx) => {
              const sourceStock = await tx.tonKho.findUnique({
                where: { khoId_hangHoaId_viTriId: { khoId: khoNguon.id, hangHoaId: hangHoa.id, viTriId: viTriDi.id } },
              });
              if (sourceStock) {
                await tx.tonKho.update({
                  where: { id: sourceStock.id },
                  data: {
                    soLuongTon: sourceStock.soLuongTon + payload.slChuyen,
                    soLuongKhaDung: sourceStock.soLuongKhaDung + payload.slChuyen,
                  },
                });
              }
              await updateSlotOccupancyStatus(tx, viTriDi.id);
              await syncStockAlertForWarehouse(tx, khoNguon.id, hangHoa.id, `SAGA Rollback ${maPC}`);
            });
          }

          await prisma.phieuChuyenKho.update({
            where: { id: transfer.id },
            data: {
              trangThai: TrangThaiPhieu.REJECTED,
              sagaStatus: SagaStatus.COMPENSATED,
              ghiChu: `[SAGA ROLLBACK] ${err.message}`,
            },
          });

          addLog(4, 'SAGA Compensation: Đã hoàn tác (COMPENSATED)', 'COMPENSATED', `Đã hoàn lại ${payload.slChuyen} ${hangHoa.donViTinh} về ${khoNguon.maKho}/${viTriDi.maViTri}`);
          void emitTransferEvent({
            transferCode: maPC,
            khoNguonId: khoNguon.id,
            khoDichId: khoDich.id,
            status: 'COMPENSATED',
            phase: 'PHASE_3_COMPENSATED',
            items: [{ maHH: hangHoa.maHH, slChuyen: payload.slChuyen }],
          });
        } catch (compErr: any) {
          await prisma.phieuChuyenKho.update({
            where: { id: transfer.id },
            data: { sagaStatus: SagaStatus.FAILED },
          });
          addLog(4, 'SAGA Compensation: Lỗi nghiêm trọng!', 'FAILED', compErr.message);
        }
      }

      return { success: false, sagaId, sagaState: 'COMPENSATED', error: err.message, logs };
    }
  }
}
