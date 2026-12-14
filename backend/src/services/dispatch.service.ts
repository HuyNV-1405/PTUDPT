import prisma from '../config/prisma';
import { TrangThaiPhieu } from '@prisma/client';
import { generateDispatchCode } from '../utils/code-generator.util';
import { enqueueStockOutbox, triggerOutboxFlush, updateSlotOccupancyStatus, syncStockAlertForWarehouse } from '../utils/sync.util';
import { InvoiceService } from './invoice.service';
import { assertWarehouseOwnership, resolveScopedKhoId } from '../utils/branch-scope.util';

export interface CreateDispatchItemDto {
  hangHoaId: string;
  viTriId: string;
  slYeuCau: number;
  slThucXuat: number;
  donGiaXuat: number;
  ghiChu?: string;
}

export interface CreateDispatchDto {
  khoId: string;
  khachHangId?: string;
  tenKhachHangMoi?: string;
  sdtKhachHangMoi?: string;
  lyDoXuat: string;
  ghiChu?: string;
  items: CreateDispatchItemDto[];
}

export class DispatchService {
  static async getAllDispatches(query: { khoId?: string; trangThai?: TrangThaiPhieu; branchCode?: string | null }) {
    const where: any = {};
    const scopedKhoId = await resolveScopedKhoId(query.branchCode ?? null, query.khoId);
    if (scopedKhoId) where.khoId = scopedKhoId;
    if (query.trangThai) where.trangThai = query.trangThai;

    return prisma.phieuXuatKho.findMany({
      where,
      include: {
        kho: true,
        khachHang: true,
        nguoiLap: { select: { id: true, maNV: true, hoTen: true, username: true } },
        nguoiDuyet: { select: { id: true, maNV: true, hoTen: true, username: true } },
        chiTiet: {
          include: {
            hangHoa: true,
            viTri: true,
          },
        },
      },
      orderBy: { ngayTao: 'desc' },
    });
  }

  static async getDispatchById(id: string, branchCode?: string | null) {
    const dispatch = await prisma.phieuXuatKho.findUnique({
      where: { id },
      include: {
        kho: true,
        khachHang: true,
        nguoiLap: { select: { id: true, maNV: true, hoTen: true, username: true } },
        nguoiDuyet: { select: { id: true, maNV: true, hoTen: true, username: true } },
        chiTiet: {
          include: {
            hangHoa: true,
            viTri: true,
          },
        },
      },
    });

    if (!dispatch) {
      throw new Error('Không tìm thấy phiếu xuất kho');
    }
    await assertWarehouseOwnership(branchCode ?? null, dispatch.khoId);
    return dispatch;
  }

  // 1. Kiểm tra tồn kho trước khi lập phiếu xuất
  static async checkInventoryAvailability(khoId: string, items: { hangHoaId: string; viTriId: string; soLuong: number }[], branchCode?: string | null) {
    await assertWarehouseOwnership(branchCode ?? null, khoId);
    const results = [];
    let allAvailable = true;

    for (const item of items) {
      const stock = await prisma.tonKho.findUnique({
        where: {
          khoId_hangHoaId_viTriId: {
            khoId,
            hangHoaId: item.hangHoaId,
            viTriId: item.viTriId,
          },
        },
        include: {
          hangHoa: true,
          viTri: true,
        },
      });

      const soLuongTon = stock ? stock.soLuongTon : 0;
      const soLuongKhaDung = stock ? stock.soLuongKhaDung : 0;
      const isDuHang = soLuongKhaDung >= item.soLuong;

      if (!isDuHang) {
        allAvailable = false;
      }

      results.push({
        hangHoaId: item.hangHoaId,
        tenHH: stock?.hangHoa.tenHH || 'Sản phẩm chưa có tồn',
        viTriId: item.viTriId,
        maViTri: stock?.viTri.maViTri || 'Vị trí chưa có hàng',
        soLuongYeuCau: item.soLuong,
        soLuongTonHienTai: soLuongTon,
        soLuongKhaDung,
        isDuHang,
      });
    }

    return { allAvailable, results };
  }

  // 2. Tạo phiếu xuất kho (Mặc định ở trạng thái PENDING)
  static async createDispatch(data: CreateDispatchDto, userId: string, branchCode?: string | null) {
    await assertWarehouseOwnership(branchCode ?? null, data.khoId);
    if (!data.items || data.items.length === 0) {
      throw new Error('Phiếu xuất kho phải có ít nhất 1 mặt hàng chi tiết');
    }

    // Kiểm tra khả năng đáp ứng tồn kho
    const availability = await this.checkInventoryAvailability(
      data.khoId,
      data.items.map((i) => ({ hangHoaId: i.hangHoaId, viTriId: i.viTriId, soLuong: i.slThucXuat }))
    );

    if (!availability.allAvailable) {
      const thieuHang = availability.results
        .filter((r) => !r.isDuHang)
        .map((r) => `"${r.tenHH}" tại vị trí ${r.maViTri} (Cần: ${r.soLuongYeuCau}, Tồn khả dụng: ${r.soLuongKhaDung})`)
        .join('; ');
      throw new Error(`Không đủ hàng tồn kho để xuất: ${thieuHang}`);
    }

    // Xử lý tự điền tên Khách Hàng mới hoặc chọn sẵn
    let finalKhachHangId = data.khachHangId;
    if (data.tenKhachHangMoi && data.tenKhachHangMoi.trim()) {
      const trimmedName = data.tenKhachHangMoi.trim();
      let existingKH = await prisma.khachHang.findFirst({
        where: { tenKH: { equals: trimmedName, mode: 'insensitive' } },
      });
      if (!existingKH) {
        const count = await prisma.khachHang.count();
        const randomNum = Math.floor(100 + Math.random() * 900);
        const maKH = `KH${count + 1}${randomNum}`;
        existingKH = await prisma.khachHang.create({
          data: {
            maKH,
            tenKH: trimmedName,
            sdt: data.sdtKhachHangMoi?.trim() || '0900000000',
            trangThai: true,
          },
        });
      }
      finalKhachHangId = existingKH.id;
    }

    if (!finalKhachHangId) {
      throw new Error('Vui lòng chọn hoặc tự nhập tên Khách Hàng');
    }

    const maPX = await generateDispatchCode();

    let tongTien = 0;
    const itemsData = data.items.map((item) => {
      const thanhTien = item.slThucXuat * item.donGiaXuat;
      tongTien += thanhTien;
      return {
        hangHoaId: item.hangHoaId,
        viTriId: item.viTriId,
        slYeuCau: item.slYeuCau,
        slThucXuat: item.slThucXuat,
        donGiaXuat: item.donGiaXuat,
        thanhTien,
        ghiChu: item.ghiChu,
      };
    });

    // Tạo phiếu xuất và tạm giữ số lượng khả dụng
    const dispatch = await prisma.$transaction(async (tx) => {
      const created = await tx.phieuXuatKho.create({
        data: {
          maPX,
          khoId: data.khoId,
          khachHangId: finalKhachHangId,
          nguoiLapId: userId,
          trangThai: TrangThaiPhieu.PENDING,
          lyDoXuat: data.lyDoXuat,
          tongTien,
          ghiChu: data.ghiChu,
          chiTiet: {
            create: itemsData,
          },
        },
        include: {
          chiTiet: true,
        },
      });

      // Tăng số lượng tạm giữ (soLuongTamGiu) và giảm tồn khả dụng (soLuongKhaDung)
      for (const item of data.items) {
        const stock = await tx.tonKho.findUnique({
          where: {
            khoId_hangHoaId_viTriId: {
              khoId: data.khoId,
              hangHoaId: item.hangHoaId,
              viTriId: item.viTriId,
            },
          },
        });
        if (stock) {
          const newTamGiu = stock.soLuongTamGiu + item.slThucXuat;
          const newKhaDung = Math.max(0, stock.soLuongTon - newTamGiu);
          await tx.tonKho.update({
            where: { id: stock.id },
            data: {
              soLuongTamGiu: newTamGiu,
              soLuongKhaDung: newKhaDung,
            },
          });
        }
        await enqueueStockOutbox(tx, {
          khoId: data.khoId,
          hangHoaId: item.hangHoaId,
          viTriId: item.viTriId,
          eventType: 'STOCK_OUT',
          maPhieu: maPX,
          ghiChu: `Tạm giữ khi lập phiếu xuất ${maPX}`,
        });
      }

      await tx.lichSuThaoTac.create({
        data: {
          nguoiDungId: userId,
          loaiThaoTac: 'TAO_PHIEU_XUAT',
          doiTuong: 'PhieuXuatKho',
          doiTuongId: created.id,
          noiDung: `Lập yêu cầu xuất kho ${maPX} với ${data.items.length} mặt hàng, tạm giữ tồn kho thành công`,
        },
      });

      return created;
    });

    triggerOutboxFlush();
    return dispatch;
  }

  // 3. PHÊ DUYỆT PHIẾU XUẤT (BẮT BUỘC DÙNG DATABASE TRANSACTION)
  // Logic: Kiểm tra tồn -> Chuyển trạng thái sang APPROVED -> Tự động Ghi sổ xuất kho (TRỪ TỒN KHO)
  static async approveDispatch(id: string, userId: string, ipAddress?: string, branchCode?: string | null) {
    const dispatch = await prisma.phieuXuatKho.findUnique({
      where: { id },
      include: {
        chiTiet: {
          include: {
            hangHoa: true,
            viTri: true,
          },
        },
      },
    });

    if (!dispatch) {
      throw new Error('Không tìm thấy phiếu xuất kho');
    }
    await assertWarehouseOwnership(branchCode ?? null, dispatch.khoId);

    if (dispatch.trangThai !== TrangThaiPhieu.PENDING) {
      throw new Error(`Phiếu xuất ${dispatch.maPX} không ở trạng thái Chờ duyệt (Trạng thái hiện tại: ${dispatch.trangThai})`);
    }

    // BẮT ĐẦU TRANSACTION TRỪ TỒN KHO
    const result = await prisma.$transaction(async (tx) => {
      // a. Duyệt từng chi tiết hàng và trừ tồn kho
      for (const item of dispatch.chiTiet) {
        const stock = await tx.tonKho.findUnique({
          where: {
            khoId_hangHoaId_viTriId: {
              khoId: dispatch.khoId,
              hangHoaId: item.hangHoaId,
              viTriId: item.viTriId,
            },
          },
        });

        if (!stock || stock.soLuongTon < item.slThucXuat) {
          throw new Error(
            `Không đủ số lượng hàng "${item.hangHoa.tenHH}" tại vị trí ${item.viTri.maViTri} để hoàn tất xuất kho (Tồn: ${stock?.soLuongTon || 0}, Cần xuất: ${item.slThucXuat})`
          );
        }

        // Trừ tồn kho thực tế và giải phóng số lượng tạm giữ
        const newTon = stock.soLuongTon - item.slThucXuat;
        const newTamGiu = Math.max(0, stock.soLuongTamGiu - item.slThucXuat);
        const newKhaDung = Math.max(0, newTon - newTamGiu);

        const updatedStock = await tx.tonKho.update({
          where: { id: stock.id },
          data: {
            soLuongTon: newTon,
            soLuongTamGiu: newTamGiu,
            soLuongKhaDung: newKhaDung,
          },
        });

        // b. Cập nhật lại trạng thái ô lưu trữ (ViTriLuuTru)
        await updateSlotOccupancyStatus(tx, item.viTriId);

        // c. KIỂM TRA ĐỊNH MỨC TỒN KHO & TỰ ĐỘNG ĐỒNG BỘ CẢNH BÁO
        await syncStockAlertForWarehouse(tx, dispatch.khoId, item.hangHoaId, `Xuất kho ${dispatch.maPX}`);

        // d. Ghi Outbox trong cùng transaction
        await enqueueStockOutbox(tx, {
          khoId: dispatch.khoId,
          hangHoaId: item.hangHoaId,
          viTriId: item.viTriId,
          eventType: 'STOCK_OUT',
          maPhieu: dispatch.maPX,
          ghiChu: `Duyệt phiếu xuất ${dispatch.maPX}`,
        });
      }

      // e. Đổi trạng thái phiếu xuất sang APPROVED
      const approvedDispatch = await tx.phieuXuatKho.update({
        where: { id },
        data: {
          trangThai: TrangThaiPhieu.APPROVED,
          nguoiDuyetId: userId,
          ngayDuyet: new Date(),
        },
      });

      // f. Khởi tạo/cập nhật Hóa đơn cục bộ từ phiếu xuất đã duyệt (chờ chốt EOD qua Kafka)
      await InvoiceService.upsertInvoiceFromDispatch(tx, dispatch.id);

      // g. Ghi nhật ký hệ thống
      await tx.lichSuThaoTac.create({
        data: {
          nguoiDungId: userId,
          loaiThaoTac: 'XUAT_KHO_DUYET',
          doiTuong: 'PhieuXuatKho',
          doiTuongId: dispatch.id,
          noiDung: `Phê duyệt phiếu xuất kho ${dispatch.maPX}, đã trừ tồn kho thành công cho khách hàng`,
          ipAddress: ipAddress || '127.0.0.1',
        },
      });

      return approvedDispatch;
    });

    triggerOutboxFlush();
    return result;
  }

  // 4. Từ chối hoặc hủy phiếu xuất (Giải phóng tạm giữ)
  static async rejectDispatch(id: string, userId: string, lyDo?: string, branchCode?: string | null) {
    const dispatch = await prisma.phieuXuatKho.findUnique({
      where: { id },
      include: { chiTiet: true },
    });

    if (!dispatch) throw new Error('Không tìm thấy phiếu xuất kho');
    await assertWarehouseOwnership(branchCode ?? null, dispatch.khoId);
    if (dispatch.trangThai !== TrangThaiPhieu.PENDING) {
      throw new Error('Chỉ có thể từ chối phiếu đang ở trạng thái Chờ duyệt');
    }

    const result = await prisma.$transaction(async (tx) => {
      // Giải phóng số lượng tạm giữ trả về tồn khả dụng
      for (const item of dispatch.chiTiet) {
        const stock = await tx.tonKho.findUnique({
          where: {
            khoId_hangHoaId_viTriId: {
              khoId: dispatch.khoId,
              hangHoaId: item.hangHoaId,
              viTriId: item.viTriId,
            },
          },
        });
        if (stock) {
          const newTamGiu = Math.max(0, stock.soLuongTamGiu - item.slThucXuat);
          const newKhaDung = Math.max(0, stock.soLuongTon - newTamGiu);
          await tx.tonKho.update({
            where: { id: stock.id },
            data: {
              soLuongTamGiu: newTamGiu,
              soLuongKhaDung: newKhaDung,
            },
          });
        }
        await enqueueStockOutbox(tx, {
          khoId: dispatch.khoId,
          hangHoaId: item.hangHoaId,
          viTriId: item.viTriId,
          eventType: 'STOCK_OUT',
          maPhieu: dispatch.maPX,
          ghiChu: `Từ chối phiếu xuất ${dispatch.maPX}, giải phóng tạm giữ`,
        });
      }

      const updated = await tx.phieuXuatKho.update({
        where: { id },
        data: {
          trangThai: TrangThaiPhieu.REJECTED,
          nguoiDuyetId: userId,
          ngayDuyet: new Date(),
          ghiChu: lyDo ? `${dispatch.ghiChu || ''} [Lý do từ chối: ${lyDo}]` : dispatch.ghiChu,
        },
      });

      await tx.lichSuThaoTac.create({
        data: {
          nguoiDungId: userId,
          loaiThaoTac: 'TU_CHOI_XUAT_KHO',
          doiTuong: 'PhieuXuatKho',
          doiTuongId: id,
          noiDung: `Từ chối phiếu xuất kho ${dispatch.maPX}, đã giải phóng tồn khả dụng`,
        },
      });

      return updated;
    });

    triggerOutboxFlush();
    return result;
  }
}

