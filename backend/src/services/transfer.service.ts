import prisma from '../config/prisma';
import { TrangThaiPhieu, LoaiChuyenKho, SagaStatus } from '@prisma/client';
import { randomUUID } from 'crypto';
import { generateTransferCode } from '../utils/code-generator.util';
import { resolveScopedKhoId, assertWarehouseOwnership } from '../utils/branch-scope.util';
import { enqueueStockOutbox, triggerOutboxFlush, updateSlotOccupancyStatus, syncStockAlertForWarehouse } from '../utils/sync.util';

export interface CreateTransferItemDto {
  hangHoaId: string;
  viTriDiId: string;
  viTriDenId: string;
  slChuyen: number;
  ghiChu?: string;
}

export interface CreateTransferDto {
  khoNguonId: string;
  khoDichId: string;
  loaiChuyen?: LoaiChuyenKho;
  ghiChu?: string;
  items: CreateTransferItemDto[];
}

export class TransferService {
  static async getAllTransfers(query: {
    khoNguonId?: string;
    khoDichId?: string;
    trangThai?: TrangThaiPhieu;
    branchCode?: string | null;
  }) {
    const where: any = {};
    if (query.branchCode) {
      const scopedNguonId = await resolveScopedKhoId(query.branchCode, query.khoNguonId);
      const scopedDichId = await resolveScopedKhoId(query.branchCode, query.khoDichId);
      where.khoNguonId = scopedNguonId;
      where.khoDichId = scopedDichId;
    } else {
      if (query.khoNguonId) where.khoNguonId = query.khoNguonId;
      if (query.khoDichId) where.khoDichId = query.khoDichId;
    }
    if (query.trangThai) where.trangThai = query.trangThai;

    return prisma.phieuChuyenKho.findMany({
      where,
      include: {
        khoNguon: true,
        khoDich: true,
        nguoiLap: { select: { id: true, maNV: true, hoTen: true, username: true } },
        nguoiDuyet: { select: { id: true, maNV: true, hoTen: true, username: true } },
        chiTiet: {
          include: {
            hangHoa: true,
            viTriDi: true,
            viTriDen: true,
          },
        },
      },
      orderBy: { ngayTao: 'desc' },
    });
  }

  static async getTransferById(id: string, branchCode: string | null = null) {
    const transfer = await prisma.phieuChuyenKho.findUnique({
      where: { id },
      include: {
        khoNguon: true,
        khoDich: true,
        nguoiLap: { select: { id: true, maNV: true, hoTen: true, username: true } },
        nguoiDuyet: { select: { id: true, maNV: true, hoTen: true, username: true } },
        chiTiet: {
          include: {
            hangHoa: true,
            viTriDi: true,
            viTriDen: true,
          },
        },
      },
    });

    if (!transfer) throw new Error('Không tìm thấy phiếu chuyển kho');
    await assertWarehouseOwnership(branchCode, transfer.khoNguonId);
    await assertWarehouseOwnership(branchCode, transfer.khoDichId);
    return transfer;
  }

  static async createTransfer(data: CreateTransferDto, userId: string, branchCode: string | null = null) {
    if (!data.items || data.items.length === 0) {
      throw new Error('Phiếu chuyển kho phải có ít nhất 1 mặt hàng chi tiết');
    }
    await assertWarehouseOwnership(branchCode, data.khoNguonId);
    await assertWarehouseOwnership(branchCode, data.khoDichId);

    const maPC = await generateTransferCode();
    const loaiChuyen = data.khoNguonId === data.khoDichId ? LoaiChuyenKho.NOI_BO_KHO : (data.loaiChuyen || LoaiChuyenKho.LIEN_KHO);

    const transfer = await prisma.phieuChuyenKho.create({
      data: {
        maPC,
        loaiChuyen,
        khoNguonId: data.khoNguonId,
        khoDichId: data.khoDichId,
        nguoiLapId: userId,
        trangThai: TrangThaiPhieu.PENDING,
        ghiChu: data.ghiChu,
        chiTiet: {
          create: data.items.map((i) => ({
            hangHoaId: i.hangHoaId,
            viTriDiId: i.viTriDiId,
            viTriDenId: i.viTriDenId,
            slChuyen: i.slChuyen,
            ghiChu: i.ghiChu,
          })),
        },
      },
      include: { chiTiet: true },
    });

    await prisma.lichSuThaoTac.create({
      data: {
        nguoiDungId: userId,
        loaiThaoTac: 'TAO_PHIEU_CHUYEN_KHO',
        doiTuong: 'PhieuChuyenKho',
        doiTuongId: transfer.id,
        noiDung: `Lập yêu cầu chuyển kho ${maPC} với ${data.items.length} mặt hàng`,
      },
    });

    return transfer;
  }

  // PHÊ DUYỆT CHUYỂN KHO (DATABASE TRANSACTION: TRỪ NGUỒN, CỘNG ĐÍCH)
  static async approveTransfer(id: string, userId: string, ipAddress?: string, branchCode: string | null = null) {
    const transfer = await prisma.phieuChuyenKho.findUnique({
      where: { id },
      include: {
        chiTiet: {
          include: {
            hangHoa: true,
            viTriDi: true,
            viTriDen: true,
          },
        },
      },
    });

    if (!transfer) throw new Error('Không tìm thấy phiếu chuyển kho');
    await assertWarehouseOwnership(branchCode, transfer.khoNguonId);
    await assertWarehouseOwnership(branchCode, transfer.khoDichId);
    if (transfer.trangThai !== TrangThaiPhieu.PENDING) {
      throw new Error(`Phiếu chuyển ${transfer.maPC} không ở trạng thái Chờ duyệt`);
    }

    const result = await prisma.$transaction(async (tx) => {
      for (const item of transfer.chiTiet) {
        // 1. Kiểm tra và trừ tồn kho tại vị trí xuất đi (Kho nguồn)
        const sourceStock = await tx.tonKho.findUnique({
          where: {
            khoId_hangHoaId_viTriId: {
              khoId: transfer.khoNguonId,
              hangHoaId: item.hangHoaId,
              viTriId: item.viTriDiId,
            },
          },
        });

        if (!sourceStock || sourceStock.soLuongKhaDung < item.slChuyen) {
          throw new Error(
            `Không đủ hàng khả dụng "${item.hangHoa.tenHH}" tại vị trí nguồn ${item.viTriDi.maViTri} để điều chuyển (Khả dụng: ${sourceStock?.soLuongKhaDung || 0}, Tồn: ${sourceStock?.soLuongTon || 0}, Chuyển: ${item.slChuyen})`
          );
        }

        // Trừ tại nguồn
        const newSourceTon = sourceStock.soLuongTon - item.slChuyen;
        const newSourceKhaDung = Math.max(0, newSourceTon - sourceStock.soLuongTamGiu);
        await tx.tonKho.update({
          where: { id: sourceStock.id },
          data: {
            soLuongTon: newSourceTon,
            soLuongKhaDung: newSourceKhaDung,
          },
        });

        // 2. Kiểm tra sức chứa tại vị trí nhận đến (Kho đích)
        const destSlot = await tx.viTriLuuTru.findUnique({ where: { id: item.viTriDenId } });
        if (!destSlot) throw new Error('Không tìm thấy vị trí ô lưu trữ đích');

        const destSlotTotal = await tx.tonKho.aggregate({
          where: { viTriId: item.viTriDenId },
          _sum: { soLuongTon: true },
        });
        const currentDestQty = destSlotTotal._sum.soLuongTon || 0;
        if (currentDestQty + item.slChuyen > destSlot.sucChua) {
          throw new Error(
            `Vị trí đích "${destSlot.maViTri}" có hạn mức sức chứa là ${destSlot.sucChua} sản phẩm (hiện đang chứa ${currentDestQty}). Không thể chuyển thêm ${item.slChuyen} sản phẩm vì sẽ vượt quá hạn mức!`
          );
        }

        // 3. Cộng tồn kho tại vị trí nhận đến (Kho đích)
        const destStock = await tx.tonKho.findUnique({
          where: {
            khoId_hangHoaId_viTriId: {
              khoId: transfer.khoDichId,
              hangHoaId: item.hangHoaId,
              viTriId: item.viTriDenId,
            },
          },
        });

        if (destStock) {
          const newDestTon = destStock.soLuongTon + item.slChuyen;
          const newDestKhaDung = Math.max(0, newDestTon - destStock.soLuongTamGiu);
          await tx.tonKho.update({
            where: { id: destStock.id },
            data: {
              soLuongTon: newDestTon,
              soLuongKhaDung: newDestKhaDung,
            },
          });
        } else {
            await tx.tonKho.create({
            data: {
              khoId: transfer.khoDichId,
              hangHoaId: item.hangHoaId,
              viTriId: item.viTriDenId,
              soLuongTon: item.slChuyen,
              soLuongKhaDung: item.slChuyen,
              soLuongTamGiu: 0,
            },
          });
        }

        // 4. Cập nhật trạng thái EMPTY / PARTIAL / FULL trên sơ đồ vị trí cho cả ô nguồn & ô đích
        await updateSlotOccupancyStatus(tx, item.viTriDiId);
        await updateSlotOccupancyStatus(tx, item.viTriDenId);

        // 5. Đồng bộ cảnh báo tồn kho cho kho nguồn & kho đích
        await syncStockAlertForWarehouse(tx, transfer.khoNguonId, item.hangHoaId, `Chuyển đi ${transfer.maPC}`);
        await syncStockAlertForWarehouse(tx, transfer.khoDichId, item.hangHoaId, `Nhận về ${transfer.maPC}`);

        // 6. Ghi Outbox cho cả nguồn & đích trong cùng transaction
        await enqueueStockOutbox(tx, {
          khoId: transfer.khoNguonId,
          hangHoaId: item.hangHoaId,
          viTriId: item.viTriDiId,
          eventType: 'STOCK_TRANSFER',
          maPhieu: transfer.maPC,
          ghiChu: `Chuyển đi từ ${item.viTriDi.maViTri}`,
        });
        await enqueueStockOutbox(tx, {
          khoId: transfer.khoDichId,
          hangHoaId: item.hangHoaId,
          viTriId: item.viTriDenId,
          eventType: 'STOCK_TRANSFER',
          maPhieu: transfer.maPC,
          ghiChu: `Nhận về tại ${item.viTriDen.maViTri}`,
        });
      }

      // 3. Cập nhật trạng thái phiếu chuyển sang APPROVED (và ghi sagaId/sagaStatus nếu là chuyển liên kho)
      const isInterSite = transfer.loaiChuyen === LoaiChuyenKho.LIEN_KHO;
      const approved = await tx.phieuChuyenKho.update({
        where: { id },
        data: {
          trangThai: TrangThaiPhieu.APPROVED,
          nguoiDuyetId: userId,
          ngayDuyet: new Date(),
          ...(isInterSite ? { sagaId: transfer.sagaId || `SAGA-${randomUUID()}`, sagaStatus: SagaStatus.COMMITTED } : {}),
        },
      });

      // 4. Ghi log
      await tx.lichSuThaoTac.create({
        data: {
          nguoiDungId: userId,
          loaiThaoTac: 'CHUYEN_KHO_DUYET',
          doiTuong: 'PhieuChuyenKho',
          doiTuongId: transfer.id,
          noiDung: `Phê duyệt phiếu chuyển kho ${transfer.maPC}, trừ tồn nguồn và cộng tồn đích thành công`,
          ipAddress: ipAddress || '127.0.0.1',
        },
      });

      return approved;
    });

    triggerOutboxFlush();
    return result;
  }

  // TỪ CHỐI DUYỆT PHIẾU CHUYỂN
  static async rejectTransfer(id: string, userId: string, lyDo?: string, branchCode: string | null = null) {
    const transfer = await prisma.phieuChuyenKho.findUnique({ where: { id } });
    if (!transfer) throw new Error('Không tìm thấy phiếu chuyển kho');
    await assertWarehouseOwnership(branchCode, transfer.khoNguonId);
    await assertWarehouseOwnership(branchCode, transfer.khoDichId);
    if (transfer.trangThai !== TrangThaiPhieu.PENDING) {
      throw new Error('Chỉ có thể từ chối phiếu đang ở trạng thái Chờ duyệt');
    }

    const updated = await prisma.phieuChuyenKho.update({
      where: { id },
      data: {
        trangThai: TrangThaiPhieu.REJECTED,
        nguoiDuyetId: userId,
        ngayDuyet: new Date(),
        ghiChu: lyDo ? `${transfer.ghiChu ? transfer.ghiChu + ' ' : ''}[Lý do từ chối: ${lyDo}]` : transfer.ghiChu,
      },
    });

    await prisma.lichSuThaoTac.create({
      data: {
        nguoiDungId: userId,
        loaiThaoTac: 'TU_CHOI_CHUYEN_KHO',
        doiTuong: 'PhieuChuyenKho',
        doiTuongId: id,
        noiDung: `Từ chối duyệt phiếu chuyển kho ${transfer.maPC}. Lý do: ${lyDo || 'Không có lý do cụ thể'}`,
      },
    });

    return updated;
  }

  // CHỈNH SỬA PHIẾU CHUYỂN KHI ĐANG PENDING
  static async updateTransfer(id: string, data: CreateTransferDto, userId: string, branchCode: string | null = null) {
    const transfer = await prisma.phieuChuyenKho.findUnique({
      where: { id },
      include: { chiTiet: true },
    });
    if (!transfer) throw new Error('Không tìm thấy phiếu chuyển kho');
    await assertWarehouseOwnership(branchCode, transfer.khoNguonId);
    await assertWarehouseOwnership(branchCode, transfer.khoDichId);
    await assertWarehouseOwnership(branchCode, data.khoNguonId);
    await assertWarehouseOwnership(branchCode, data.khoDichId);
    if (transfer.trangThai !== TrangThaiPhieu.PENDING) {
      throw new Error('Chỉ có thể chỉnh sửa phiếu đang ở trạng thái Chờ duyệt');
    }

    if (!data.items || data.items.length === 0) {
      throw new Error('Phiếu chuyển kho phải có ít nhất 1 mặt hàng chi tiết');
    }

    const updated = await prisma.$transaction(async (tx) => {
      // Xóa chi tiết cũ và tạo lại chi tiết mới
      await tx.chiTietChuyenKho.deleteMany({
        where: { phieuChuyenId: id },
      });

      return tx.phieuChuyenKho.update({
        where: { id },
        data: {
          ghiChu: data.ghiChu,
          chiTiet: {
            create: data.items.map((i) => ({
              hangHoaId: i.hangHoaId,
              viTriDiId: i.viTriDiId,
              viTriDenId: i.viTriDenId,
              slChuyen: i.slChuyen,
              ghiChu: i.ghiChu,
            })),
          },
        },
        include: {
          chiTiet: {
            include: {
              hangHoa: true,
              viTriDi: true,
              viTriDen: true,
            },
          },
        },
      });
    });

    await prisma.lichSuThaoTac.create({
      data: {
        nguoiDungId: userId,
        loaiThaoTac: 'CAP_NHAT_PHIEU_CHUYEN_KHO',
        doiTuong: 'PhieuChuyenKho',
        doiTuongId: id,
        noiDung: `Cập nhật thông tin phiếu chuyển kho ${transfer.maPC}`,
      },
    });

    return updated;
  }
}

