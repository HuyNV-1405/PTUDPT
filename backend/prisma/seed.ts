import { PrismaClient, Role, UserStatus, TrangThaiViTri, TrangThaiPhieu, LoaiCanhBao, TrangThaiCanhBao, LoaiChuyenKho } from '@prisma/client';
import * as bcrypt from 'bcryptjs';

const prisma = new PrismaClient();

async function main() {
  console.log('🚀 Bắt đầu quá trình Seeding dữ liệu cho Hệ thống Quản lý Kho (WMS)...');

  // ========================================================
  // 1. DỌN DẸP DỮ LIỆU CŨ (Clean up tables theo đúng thứ tự FK)
  // ========================================================
  console.log('🧹 Đang làm sạch dữ liệu cũ...');
  await prisma.hoaDon.deleteMany();
  await prisma.baoCaoHoaDonNgay.deleteMany();
  await prisma.suKienDongBo.deleteMany();
  await prisma.lichSuThaoTac.deleteMany();
  await prisma.canhBaoTonKho.deleteMany();
  await prisma.chiTietKiemKe.deleteMany();
  await prisma.phieuKiemKe.deleteMany();
  await prisma.chiTietChuyenKho.deleteMany();
  await prisma.phieuChuyenKho.deleteMany();
  await prisma.chiTietXuatKho.deleteMany();
  await prisma.phieuXuatKho.deleteMany();
  await prisma.chiTietNhapKho.deleteMany();
  await prisma.phieuNhapKho.deleteMany();
  await prisma.tonKho.deleteMany();
  await prisma.viTriLuuTru.deleteMany();
  await prisma.khuVuc.deleteMany();
  await prisma.hangHoa.deleteMany();
  await prisma.loaiHang.deleteMany();
  await prisma.khachHang.deleteMany();
  await prisma.nhaCungCap.deleteMany();
  await prisma.kho.deleteMany();
  await prisma.user.deleteMany();

  // ========================================================
  // 2. KHỞI TẠO TÀI KHOẢN NGƯỜI DÙNG & VAI TRÒ (Users)
  // ========================================================
  console.log('👤 Đang tạo danh sách tài khoản người dùng...');
  const salt = bcrypt.genSaltSync(10);

  const admin = await prisma.user.create({
    data: {
      maNV: 'ADMIN01',
      username: 'admin',
      password: bcrypt.hashSync('Admin@123', salt),
      hoTen: 'Nguyễn Văn Quản Trị',
      email: 'admin@wms.com',
      sdt: '0901234567',
      role: Role.ADMIN,
      maChiNhanh: 'CENTRAL',
      trangThai: UserStatus.ACTIVE,
    },
  });

  const managerHN = await prisma.user.create({
    data: {
      maNV: 'KHOHN01',
      username: 'kho_hn',
      password: bcrypt.hashSync('Khohn@123', salt),
      hoTen: 'Nguyễn Văn Thủ Kho Hà Nội',
      email: 'khohn@wms.com',
      sdt: '0912345678',
      role: Role.QUAN_LY_KHO,
      maChiNhanh: 'KHO-HN',
      trangThai: UserStatus.ACTIVE,
    },
  });

  const managerHCM = await prisma.user.create({
    data: {
      maNV: 'KHOHCM01',
      username: 'kho_hcm',
      password: bcrypt.hashSync('Khohcm@123', salt),
      hoTen: 'Trần Thị Thủ Kho TP.HCM',
      email: 'khohcm@wms.com',
      sdt: '0923456789',
      role: Role.QUAN_LY_KHO,
      maChiNhanh: 'KHO-HCM',
      trangThai: UserStatus.ACTIVE,
    },
  });

  // ========================================================
  // 3. MASTER DATA: DANH MỤC HÀNG HÓA (LoaiHang)
  // ========================================================
  console.log('🏷️ Đang tạo danh mục hàng hóa...');
  const catDienTu = await prisma.loaiHang.create({
    data: {
      maLoai: 'LH-DIENTU',
      tenLoai: 'Thiết Bị Điện Tử & Công Nghệ',
      moTa: 'Điện thoại, máy tính bảng, linh kiện và phụ kiện điện tử',
    },
  });

  const catGiaDung = await prisma.loaiHang.create({
    data: {
      maLoai: 'LH-GIADUNG',
      tenLoai: 'Điện Gia Dụng & Nhà Cửa',
      moTa: 'Nồi cơm điện, quạt máy, ấm siêu tốc, máy xay sinh tố',
    },
  });

  const catThucPham = await prisma.loaiHang.create({
    data: {
      maLoai: 'LH-THUCPHAM',
      tenLoai: 'Thực Phẩm & Đồ Uống',
      moTa: 'Thực phẩm khô, sữa tiệt trùng, nước uống đóng chai',
    },
  });

  const catHoaMyPham = await prisma.loaiHang.create({
    data: {
      maLoai: 'LH-HOAMYPHAM',
      tenLoai: 'Hóa Mỹ Phẩm & Chăm Sóc Nhà Cửa',
      moTa: 'Nước giặt, xà phòng, dầu gội, nước rửa chén',
    },
  });

  // ========================================================
  // 4. MASTER DATA: NHÀ CUNG CẤP & KHÁCH HÀNG
  // ========================================================
  console.log('🏢 Đang tạo Nhà cung cấp & Khách hàng...');
  const nccSamsung = await prisma.nhaCungCap.create({
    data: {
      maNCC: 'NCC-SS',
      tenNCC: 'Công ty TNHH Samsung Electronics Việt Nam',
      sdt: '0243888999',
      email: 'contact@samsung.com.vn',
      diaChi: 'KCN Yên Phong 1, Yên Phong, Bắc Ninh',
      nguoiLienHe: 'Mr. Park / Trưởng đại diện',
    },
  });

  const nccSunhouse = await prisma.nhaCungCap.create({
    data: {
      maNCC: 'NCC-SUN',
      tenNCC: 'Công ty Cổ phần Tập đoàn Sunhouse',
      sdt: '0243736666',
      email: 'sales@sunhouse.com.vn',
      diaChi: 'Tầng 12, Tòa nhà Richy, Cầu Giấy, Hà Nội',
      nguoiLienHe: 'Bà Nguyễn Thị Mai',
    },
  });

  const nccVinamilk = await prisma.nhaCungCap.create({
    data: {
      maNCC: 'NCC-VNM',
      tenNCC: 'Công ty Cổ phần Sữa Việt Nam (Vinamilk)',
      sdt: '0285415555',
      email: 'vinamilk@vinamilk.com.vn',
      diaChi: '10 Tân Trào, Tân Phú, Quận 7, TP. Hồ Chí Minh',
      nguoiLienHe: 'Ông Trần Văn Nam',
    },
  });

  const nccUnilever = await prisma.nhaCungCap.create({
    data: {
      maNCC: 'NCC-ULV',
      tenNCC: 'Công ty TNHH Quốc tế Unilever Việt Nam',
      sdt: '0285413568',
      email: 'careline@unilever.com',
      diaChi: '156 Nguyễn Lương Bằng, Tân Phú, Quận 7, TP. Hồ Chí Minh',
      nguoiLienHe: 'Ms. Hoàng Thanh',
    },
  });

  // Khách hàng
  const khWinmart = await prisma.khachHang.create({
    data: {
      maKH: 'KH-WINMART',
      tenKH: 'Chuỗi Hệ thống Siêu thị WinMart',
      sdt: '02471066866',
      email: 'procurement@winmart.vn',
      diaChi: 'Số 7 Bằng Lăng 1, KĐT Vinhomes Riverside, Long Biên, Hà Nội',
    },
  });

  const khTgdd = await prisma.khachHang.create({
    data: {
      maKH: 'KH-TGDD',
      tenKH: 'Công ty Cổ phần Đầu tư Thế Giới Di Động',
      sdt: '02838125960',
      email: 'muahang@thegioididong.com',
      diaChi: 'Tòa nhà MWG, Lô T2-1.2, Đường D1, KCNC, TP. Thủ Đức, TP.HCM',
    },
  });

  const khBachHoaXanh = await prisma.khachHang.create({
    data: {
      maKH: 'KH-BHX',
      tenKH: 'Chuỗi Cửa Hàng Bách Hóa Xanh',
      sdt: '19001908',
      email: 'cskh@bachhoaxanh.com',
      diaChi: '128 Trần Quang Khải, Tân Định, Quận 1, TP.HCM',
    },
  });

  // ========================================================
  // 5. MASTER DATA: SẢN PHẨM HÀNG HÓA (HangHoa)
  // ========================================================
  console.log('📦 Đang tạo danh sách mặt hàng...');
  const spGalaxyS24 = await prisma.hangHoa.create({
    data: {
      maHH: 'SP-SS-S24',
      tenHH: 'Điện thoại thông minh Samsung Galaxy S24 256GB',
      donViTinh: 'Chiếc',
      giaNhap: 16500000,
      giaXuat: 19990000,
      dinhMucToiThieu: 20,
      dinhMucToiDa: 2000,
      loaiHangId: catDienTu.id,
      nhaCungCapId: nccSamsung.id,
      moTa: 'Flagship Samsung AI camera 50MP, RAM 8GB, Pin 4000mAh',
    },
  });

  const spMonitor = await prisma.hangHoa.create({
    data: {
      maHH: 'SP-SS-M27',
      tenHH: 'Màn hình máy tính Samsung 27 inch IPS FHD 100Hz',
      donViTinh: 'Chiếc',
      giaNhap: 2800000,
      giaXuat: 3690000,
      dinhMucToiThieu: 20,
      dinhMucToiDa: 2000,
      loaiHangId: catDienTu.id,
      nhaCungCapId: nccSamsung.id,
      moTa: 'Màn hình văn phòng viền mỏng chân chữ Y tấm nền IPS',
    },
  });

  const spNoiCom = await prisma.hangHoa.create({
    data: {
      maHH: 'SP-SUN-NC18',
      tenHH: 'Nồi cơm điện tử Sunhouse 1.8L lòng nồi chống dính',
      donViTinh: 'Chiếc',
      giaNhap: 680000,
      giaXuat: 920000,
      dinhMucToiThieu: 20,
      dinhMucToiDa: 2000,
      loaiHangId: catGiaDung.id,
      nhaCungCapId: nccSunhouse.id,
      moTa: 'Nồi cơm nhiều chế độ nấu, hẹn giờ 24h, công suất 860W',
    },
  });

  const spQuat = await prisma.hangHoa.create({
    data: {
      maHH: 'SP-SUN-QT01',
      tenHH: 'Quạt điều hòa làm mát không khí Sunhouse SHD7727',
      donViTinh: 'Chiếc',
      giaNhap: 1850000,
      giaXuat: 2490000,
      dinhMucToiThieu: 20, // Sẽ tạo tồn thực tế = 4 để kích hoạt CẢNH BÁO TỒN THẤP
      dinhMucToiDa: 2000,
      loaiHangId: catGiaDung.id,
      nhaCungCapId: nccSunhouse.id,
      moTa: 'Dung tích bình chứa 40L, diện tích làm mát 35m2',
    },
  });

  const spSuaVnm = await prisma.hangHoa.create({
    data: {
      maHH: 'SP-VNM-SUA1L',
      tenHH: 'Sữa tươi tiệt trùng Vinamilk 100% 1L (Thùng 12 hộp)',
      donViTinh: 'Thùng',
      giaNhap: 310000,
      giaXuat: 380000,
      dinhMucToiThieu: 20,
      dinhMucToiDa: 2000,
      loaiHangId: catThucPham.id,
      nhaCungCapId: nccVinamilk.id,
      moTa: 'Sữa tươi nguyên chất có đường tiệt trùng công nghệ UHT',
    },
  });

  const spOmo = await prisma.hangHoa.create({
    data: {
      maHH: 'SP-ULV-OMO36',
      tenHH: 'Nước giặt OMO Matic Chuyên Gia Cửa Trước Túi 3.6kg',
      donViTinh: 'Túi',
      giaNhap: 145000,
      giaXuat: 185000,
      dinhMucToiThieu: 20,
      dinhMucToiDa: 2000,
      loaiHangId: catHoaMyPham.id,
      nhaCungCapId: nccUnilever.id,
      moTa: 'Xoáy bay vết bẩn cứng đầu, bảo vệ màu vải',
    },
  });

  // ========================================================
  // 6-9. SƠ ĐỒ 2 KHO CHI NHÁNH ĐỘC LẬP (KHO-HN & KHO-HCM)
  // ========================================================
  console.log('🗺️ Đang thiết lập 2 kho chi nhánh (KHO-HN, KHO-HCM), tồn kho và giao dịch tách biệt...');

  const branches = [
    {
      maKho: 'KHO-HN',
      prefix: 'HN',
      tenKho: 'Kho Miền Bắc - Chi nhánh Hà Nội',
      diaChi: 'Lô CN5, Cụm Công nghiệp Ngọc Hồi, Thanh Trì, Hà Nội',
      manager: managerHN,
      s24Qty: 45,
      monitorQty: 60,
      noiComQty: 85,
      quatQty: 4,
      suaQty: 150,
      omoQty: 110,
      pendingImportQty: 30,
      pendingExportQty: 10,
      transferQty: 5,
    },
    {
      maKho: 'KHO-HCM',
      prefix: 'HCM',
      tenKho: 'Kho Miền Nam - Chi nhánh TP.HCM',
      diaChi: 'Lô I-3b, Khu Công Nghệ Cao, TP. Thủ Đức, TP. Hồ Chí Minh',
      manager: managerHCM,
      s24Qty: 35,
      monitorQty: 50,
      noiComQty: 70,
      quatQty: 6,
      suaQty: 120,
      omoQty: 95,
      pendingImportQty: 25,
      pendingExportQty: 8,
      transferQty: 4,
    },
  ];

  for (const branch of branches) {
    const kho = await prisma.kho.create({
      data: {
        maKho: branch.maKho,
        tenKho: branch.tenKho,
        diaChi: branch.diaChi,
        nguoiQuanLyId: branch.manager.id,
      },
    });

    const kvElectronics = await prisma.khuVuc.create({
      data: {
        maKhuVuc: `${branch.prefix}-KVA`,
        tenKhuVuc: `Khu A (${branch.prefix}) - Thiết Bị Điện Tử & Giá Trị Cao`,
        khoId: kho.id,
        moTa: 'Phòng kín, có camera giám sát và kiểm soát độ ẩm',
      },
    });

    const kvGiadung = await prisma.khuVuc.create({
      data: {
        maKhuVuc: `${branch.prefix}-KVB`,
        tenKhuVuc: `Khu B (${branch.prefix}) - Hàng Điện Gia Dụng & Cồng Kềnh`,
        khoId: kho.id,
        moTa: 'Khu kệ cao tầng, có lối xe nâng di chuyển chuyên dụng',
      },
    });

    const kvTieuDung = await prisma.khuVuc.create({
      data: {
        maKhuVuc: `${branch.prefix}-KVC`,
        tenKhuVuc: `Khu C (${branch.prefix}) - Hàng Tiêu Dùng & Thực Phẩm Khô`,
        khoId: kho.id,
        moTa: 'Khu bảo quản tiêu chuẩn thoáng mát, pallet sàn',
      },
    });

    const viTriKVA_K1_T1_O1 = await prisma.viTriLuuTru.create({
      data: {
        maViTri: `${branch.prefix}-KVA-K1-T1-O1`,
        khoId: kho.id,
        khuVucId: kvElectronics.id,
        ke: 'K1',
        tang: 'T1',
        o: 'O1',
        sucChua: 10000,
        trangThai: TrangThaiViTri.PARTIAL,
        moTa: `Kệ 1, Tầng 1, Ô 1 (${branch.maKho}) - Chuyên chứa điện thoại smartphone`,
      },
    });

    const viTriKVA_K1_T1_O2 = await prisma.viTriLuuTru.create({
      data: {
        maViTri: `${branch.prefix}-KVA-K1-T1-O2`,
        khoId: kho.id,
        khuVucId: kvElectronics.id,
        ke: 'K1',
        tang: 'T1',
        o: 'O2',
        sucChua: 10000,
        trangThai: TrangThaiViTri.EMPTY,
        moTa: `Kệ 1, Tầng 1, Ô 2 (${branch.maKho}) - Ô trống dự phòng nhận hàng chuyển vị trí`,
      },
    });

    const viTriKVA_K1_T2_O1 = await prisma.viTriLuuTru.create({
      data: {
        maViTri: `${branch.prefix}-KVA-K1-T2-O1`,
        khoId: kho.id,
        khuVucId: kvElectronics.id,
        ke: 'K1',
        tang: 'T2',
        o: 'O1',
        sucChua: 10000,
        trangThai: TrangThaiViTri.PARTIAL,
        moTa: `Kệ 1, Tầng 2, Ô 1 (${branch.maKho}) - Chứa màn hình hiển thị`,
      },
    });

    const viTriKVB_K1_T1_O1 = await prisma.viTriLuuTru.create({
      data: {
        maViTri: `${branch.prefix}-KVB-K1-T1-O1`,
        khoId: kho.id,
        khuVucId: kvGiadung.id,
        ke: 'K1',
        tang: 'T1',
        o: 'O1',
        sucChua: 10000,
        trangThai: TrangThaiViTri.PARTIAL,
        moTa: `Kệ 1, Tầng 1, Ô 1 (${branch.maKho}) - Chứa nồi cơm điện tử`,
      },
    });

    const viTriKVB_K1_T1_O2 = await prisma.viTriLuuTru.create({
      data: {
        maViTri: `${branch.prefix}-KVB-K1-T1-O2`,
        khoId: kho.id,
        khuVucId: kvGiadung.id,
        ke: 'K1',
        tang: 'T1',
        o: 'O2',
        sucChua: 10000,
        trangThai: TrangThaiViTri.PARTIAL,
        moTa: `Kệ 1, Tầng 1, Ô 2 (${branch.maKho}) - Chứa quạt điều hòa (Sắp hết)`,
      },
    });

    const viTriKVC_K1_T1_O1 = await prisma.viTriLuuTru.create({
      data: {
        maViTri: `${branch.prefix}-KVC-K1-T1-O1`,
        khoId: kho.id,
        khuVucId: kvTieuDung.id,
        ke: 'K1',
        tang: 'T1',
        o: 'O1',
        sucChua: 10000,
        trangThai: TrangThaiViTri.PARTIAL,
        moTa: `Kệ 1, Tầng 1, Ô 1 (${branch.maKho}) - Chứa sữa Vinamilk`,
      },
    });

    const viTriKVC_K1_T1_O2 = await prisma.viTriLuuTru.create({
      data: {
        maViTri: `${branch.prefix}-KVC-K1-T1-O2`,
        khoId: kho.id,
        khuVucId: kvTieuDung.id,
        ke: 'K1',
        tang: 'T1',
        o: 'O2',
        sucChua: 10000,
        trangThai: TrangThaiViTri.PARTIAL,
        moTa: `Kệ 1, Tầng 1, Ô 2 (${branch.maKho}) - Chứa nước giặt Omo`,
      },
    });

    // Tồn kho ban đầu cho chi nhánh
    const stockItems = [
      { sp: spGalaxyS24, viTri: viTriKVA_K1_T1_O1, qty: branch.s24Qty },
      { sp: spMonitor, viTri: viTriKVA_K1_T2_O1, qty: branch.monitorQty },
      { sp: spNoiCom, viTri: viTriKVB_K1_T1_O1, qty: branch.noiComQty },
      { sp: spQuat, viTri: viTriKVB_K1_T1_O2, qty: branch.quatQty },
      { sp: spSuaVnm, viTri: viTriKVC_K1_T1_O1, qty: branch.suaQty },
      { sp: spOmo, viTri: viTriKVC_K1_T1_O2, qty: branch.omoQty },
    ];

    for (const item of stockItems) {
      await prisma.tonKho.create({
        data: {
          khoId: kho.id,
          hangHoaId: item.sp.id,
          viTriId: item.viTri.id,
          soLuongTon: item.qty,
          soLuongKhaDung: item.qty,
          soLuongTamGiu: 0,
        },
      });
    }

    // Cảnh báo tồn kho thấp cho chi nhánh
    await prisma.canhBaoTonKho.create({
      data: {
        khoId: kho.id,
        hangHoaId: spQuat.id,
        loaiCanhBao: LoaiCanhBao.DUOI_MUC_TOI_THIEU,
        mucTonHienTai: branch.quatQty,
        mucTonToiThieu: 20,
        mucTonToiDa: 2000,
        trangThai: TrangThaiCanhBao.CHUA_XU_LY,
        noiDung: `Mặt hàng "Quạt điều hòa làm mát không khí Sunhouse" tại ${branch.tenKho} chỉ còn ${branch.quatQty} chiếc, thấp hơn định mức tối thiểu (20 chiếc). Cần đề xuất nhập thêm hàng!`,
      },
    });

    // Phiếu Nhập 1: Đã duyệt (APPROVED)
    await prisma.phieuNhapKho.create({
      data: {
        maPN: `PN-${branch.prefix}-202611-001`,
        ngayNhap: new Date(Date.now() - 3 * 24 * 60 * 60 * 1000),
        khoId: kho.id,
        nhaCungCapId: nccSamsung.id,
        nguoiLapId: branch.manager.id,
        nguoiDuyetId: branch.manager.id,
        ngayDuyet: new Date(Date.now() - 3 * 24 * 60 * 60 * 1000),
        trangThai: TrangThaiPhieu.APPROVED,
        ketQuaKiemTra: 'Hàng nguyên seal, đủ số lượng theo hóa đơn, tem chống hàng giả đầy đủ',
        tongTien: branch.s24Qty * 16500000,
        ghiChu: `Nhập lô hàng Samsung đầu kỳ tại ${branch.tenKho}`,
        chiTiet: {
          create: [
            {
              hangHoaId: spGalaxyS24.id,
              viTriId: viTriKVA_K1_T1_O1.id,
              slYeuCau: branch.s24Qty,
              slThucNhap: branch.s24Qty,
              donGiaNhap: 16500000,
              thanhTien: branch.s24Qty * 16500000,
              ghiChu: `Đã cất gọn vào ô ${viTriKVA_K1_T1_O1.maViTri}`,
            },
          ],
        },
      },
    });

    // Phiếu Nhập 2: Đang chờ duyệt (PENDING)
    await prisma.phieuNhapKho.create({
      data: {
        maPN: `PN-${branch.prefix}-202611-002`,
        ngayNhap: new Date(),
        khoId: kho.id,
        nhaCungCapId: nccSunhouse.id,
        nguoiLapId: branch.manager.id,
        trangThai: TrangThaiPhieu.PENDING,
        ketQuaKiemTra: 'Đã kiểm đếm ngoại quan, hàng mới 100%, đang chờ trưởng kho duyệt nhập sổ',
        tongTien: branch.pendingImportQty * 680000,
        ghiChu: `Yêu cầu nhập bổ sung ${branch.pendingImportQty} nồi cơm điện tử Sunhouse (${branch.maKho})`,
        chiTiet: {
          create: [
            {
              hangHoaId: spNoiCom.id,
              viTriId: viTriKVB_K1_T1_O1.id,
              slYeuCau: branch.pendingImportQty,
              slThucNhap: branch.pendingImportQty,
              donGiaNhap: 680000,
              thanhTien: branch.pendingImportQty * 680000,
              ghiChu: `Dự kiến xếp vào ô ${viTriKVB_K1_T1_O1.maViTri}`,
            },
          ],
        },
      },
    });

    // Phiếu Xuất 1: Đang chờ duyệt (PENDING)
    const targetCustomer = branch.maKho === 'KHO-HN' ? khTgdd : khBachHoaXanh;
    await prisma.phieuXuatKho.create({
      data: {
        maPX: `PX-${branch.prefix}-202611-001`,
        ngayXuat: new Date(),
        khoId: kho.id,
        khachHangId: targetCustomer.id,
        nguoiLapId: branch.manager.id,
        trangThai: TrangThaiPhieu.PENDING,
        lyDoXuat: `Xuất giao hàng theo đơn đặt hàng tại ${branch.tenKho}`,
        tongTien: branch.pendingExportQty * 19990000,
        ghiChu: `Đơn xuất kho nội bộ chi nhánh ${branch.maKho}`,
        chiTiet: {
          create: [
            {
              hangHoaId: spGalaxyS24.id,
              viTriId: viTriKVA_K1_T1_O1.id,
              slYeuCau: branch.pendingExportQty,
              slThucXuat: branch.pendingExportQty,
              donGiaXuat: 19990000,
              thanhTien: branch.pendingExportQty * 19990000,
              ghiChu: `Lấy từ ô ${viTriKVA_K1_T1_O1.maViTri}`,
            },
          ],
        },
      },
    });

    // Phiếu Chuyển Vị Trí 1: Đang chờ duyệt (PENDING)
    await prisma.phieuChuyenKho.create({
      data: {
        maPC: `PC-${branch.prefix}-202611-001`,
        ngayLap: new Date(),
        loaiChuyen: LoaiChuyenKho.NOI_BO_KHO,
        khoNguonId: kho.id,
        khoDichId: kho.id,
        nguoiLapId: branch.manager.id,
        trangThai: TrangThaiPhieu.PENDING,
        ghiChu: `Chuyển ${branch.transferQty} Galaxy S24 sang ô dự phòng trong ${branch.tenKho}`,
        chiTiet: {
          create: [
            {
              hangHoaId: spGalaxyS24.id,
              viTriDiId: viTriKVA_K1_T1_O1.id,
              viTriDenId: viTriKVA_K1_T1_O2.id,
              slChuyen: branch.transferQty,
              ghiChu: `Chuyển nội bộ tại ${branch.maKho}`,
            },
          ],
        },
      },
    });
  }

  // ========================================================
  // 10. LỊCH SỬ THAO TÁC HỆ THỐNG (Audit Log)
  // ========================================================
  await prisma.lichSuThaoTac.create({
    data: {
      nguoiDungId: admin.id,
      loaiThaoTac: 'SYSTEM_SEED',
      doiTuong: 'DATABASE',
      doiTuongId: 'INIT',
      noiDung: 'Khởi tạo hệ thống phân tách 2 chi nhánh (KHO-HN & KHO-HCM) và site chính (ADMIN)',
      duLieuThayDoi: {
        version: '2.0.0',
        environment: 'Docker PostgreSQL (Multi-Branch Scoped)',
      },
      ipAddress: '127.0.0.1',
    },
  });

  console.log('✅ Hoàn tất Seeding thành công 100%!');
  console.log('========================================================');
  console.log('DANH SÁCH TÀI KHOẢN MẪU (Mật khẩu đã băm bcrypt):');
  console.log('1. Quản trị viên (Admin):    admin / Admin@123');
  console.log('2. Quản lý kho HN:           kho_hn / Khohn@123');
  console.log('3. Quản lý kho HCM:          kho_hcm / Khohcm@123');
  console.log('========================================================');
}

main()
  .catch((e) => {
    console.error('❌ Lỗi Seeding:', e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
