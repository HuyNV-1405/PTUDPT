export type Role = 'ADMIN' | 'QUAN_LY_KHO';
export type TrangThaiPhieu = 'PENDING' | 'APPROVED' | 'REJECTED';
export type TrangThaiViTri = 'EMPTY' | 'PARTIAL' | 'FULL' | 'MAINTENANCE';
export type LoaiCanhBao = 'HET_HANG' | 'DUOI_MUC_TOI_THIEU' | 'VUOT_MUC_TOI_DA' | 'CHENH_LECH_KIEM_KE';

export interface User {
  id: string;
  maNV: string;
  username: string;
  hoTen: string;
  email?: string;
  sdt?: string;
  role: Role;
  assignedSite?: 'SITE_CENTRAL' | 'SITE_HN' | 'SITE_HCM';
  trangThai?: 'ACTIVE' | 'INACTIVE';
  ngayTao?: string;
}

export interface LoaiHang {
  id: string;
  maLoai: string;
  tenLoai: string;
  moTa?: string;
}

export interface NhaCungCap {
  id: string;
  maNCC: string;
  tenNCC: string;
  sdt: string;
  diaChi?: string;
  nguoiLienHe?: string;
}

export interface KhachHang {
  id: string;
  maKH: string;
  tenKH: string;
  sdt: string;
  diaChi?: string;
}

export interface Product {
  id: string;
  maHH: string;
  tenHH: string;
  donViTinh: string;
  giaNhap: number;
  giaXuat: number;
  dinhMucToiThieu: number;
  dinhMucToiDa: number;
  loaiHangId: string;
  nhaCungCapId?: string;
  moTa?: string;
  tongTon: number;
  tongKhaDung: number;
  loaiHang?: LoaiHang;
  nhaCungCap?: NhaCungCap;
  canhBao?: {
    isUnderMin: boolean;
    isOverMax: boolean;
    isOutOfStock: boolean;
  };
  tonKho?: TonKhoItem[];
}

export interface Kho {
  id: string;
  maKho: string;
  tenKho: string;
  diaChi: string;
}

export interface KhuVuc {
  id: string;
  maKhuVuc: string;
  tenKhuVuc: string;
  khoId: string;
}

export interface ViTriLuuTru {
  id: string;
  maViTri: string;
  khoId: string;
  khuVucId: string;
  ke: string;
  tang: string;
  o: string;
  sucChua: number;
  trangThai: TrangThaiViTri;
  currentStoredQty?: number;
  occupancyRate?: number;
  kho?: Kho;
  khuVuc?: KhuVuc;
  tonKho?: {
    id: string;
    hangHoaId: string;
    soLuongTon: number;
    hangHoa: Product;
  }[];
}

export interface TonKhoItem {
  id: string;
  khoId: string;
  hangHoaId: string;
  viTriId: string;
  soLuongTon: number;
  soLuongKhaDung: number;
  soLuongTamGiu: number;
  kho: Kho;
  hangHoa: Product;
  viTri: ViTriLuuTru;
}

export interface ReceiptItem {
  id?: string;
  hangHoaId: string;
  viTriId: string;
  slYeuCau: number;
  slThucNhap: number;
  donGiaNhap: number;
  thanhTien?: number;
  hangHoa?: Product;
  viTri?: ViTriLuuTru;
}

export interface Receipt {
  id: string;
  maPN: string;
  ngayNhap: string;
  khoId: string;
  nhaCungCapId: string;
  nguoiLapId: string;
  nguoiDuyetId?: string;
  ngayDuyet?: string;
  trangThai: TrangThaiPhieu;
  ketQuaKiemTra?: string;
  tongTien: number;
  ghiChu?: string;
  kho: Kho;
  nhaCungCap: NhaCungCap;
  nguoiLap: User;
  nguoiDuyet?: User;
  chiTiet: ReceiptItem[];
}

export interface DispatchItem {
  id?: string;
  hangHoaId: string;
  viTriId: string;
  slYeuCau: number;
  slThucXuat: number;
  donGiaXuat: number;
  thanhTien?: number;
  hangHoa?: Product;
  viTri?: ViTriLuuTru;
}

export interface Dispatch {
  id: string;
  maPX: string;
  ngayXuat: string;
  khoId: string;
  khachHangId: string;
  nguoiLapId: string;
  nguoiDuyetId?: string;
  ngayDuyet?: string;
  trangThai: TrangThaiPhieu;
  lyDoXuat: string;
  tongTien: number;
  ghiChu?: string;
  kho: Kho;
  khachHang: KhachHang;
  nguoiLap: User;
  nguoiDuyet?: User;
  chiTiet: DispatchItem[];
}

export interface CanhBao {
  id: string;
  khoId: string;
  hangHoaId: string;
  loaiCanhBao: LoaiCanhBao;
  mucTonHienTai: number;
  mucTonToiThieu: number;
  mucTonToiDa: number;
  trangThai: 'CHUA_XU_LY' | 'DA_XU_LY';
  noiDung: string;
  ngayTao: string;
  kho: Kho;
  hangHoa: Product;
}

export interface DashboardStats {
  overview: {
    totalProducts: number;
    totalWarehouses: number;
    totalStockQty: number;
    totalStockValue: number;
    alertCount: number;
    pendingReceipts: number;
    pendingDispatches: number;
  };
  alerts: CanhBao[];
  recentTransactions: {
    receipts: Receipt[];
    dispatches: Dispatch[];
  };
}

export interface NotificationItem {
  id: string;
  type: 'DISPATCH_APPROVED' | 'DISPATCH_REJECTED' | 'DISPATCH_PENDING' | 'RECEIPT_APPROVED' | 'RECEIPT_REJECTED' | 'RECEIPT_PENDING';
  title: string;
  message: string;
  targetTab: 'dispatches' | 'receipts';
  targetId: string;
  targetCode: string;
  status: string;
  createdAt: string;
  actor?: string;
}

export type LoaiHoaDon = 'NHAP_KHO' | 'XUAT_KHO';

export interface InvoiceItemDetail {
  maHH: string;
  tenHH: string;
  donViTinh: string;
  maViTri: string;
  soLuong: number;
  donGia: number;
  thanhTien: number;
}

export interface HoaDon {
  id: string;
  maHD: string;
  loaiHoaDon: LoaiHoaDon;
  maPhieuGoc: string;
  phieuGocId: string;
  maKho: string;
  tenKho: string;
  ngayHoaDon: string;
  ngayDuyet: string;
  doiTac: string;
  nguoiLapTen: string;
  nguoiDuyetTen: string;
  soMatHang: number;
  tongSoLuong: number;
  tongTien: number;
  chiTietItems: InvoiceItemDetail[];
  ghiChu?: string;
  daDongBo: boolean;
  ngayDongBo?: string;
}

export interface BaoCaoHoaDonNgay {
  id: string;
  ngayBaoCao: string;
  maKho: string;
  tenKho: string;
  soHoaDonNhap: number;
  tongTienNhap: number;
  soHoaDonXuat: number;
  tongTienXuat: number;
  chenhLechThuChi: number;
  tongSoHoaDon: number;
  nguonDongBo: string;
  trangThaiDongBo: string;
  traceId?: string;
  lanDongBoCuoi: string;
}

export interface InvoicesDashboardData {
  siteId: string;
  isCentral: boolean;
  defaultDate: string;
  invoices: HoaDon[];
  dailySummaries: BaoCaoHoaDonNgay[];
  overview: {
    tongSoHoaDon: number;
    soHoaDonNhap: number;
    tongTienNhap: number;
    soHoaDonXuat: number;
    tongTienXuat: number;
    chenhLechThuChi: number;
    chuaDongBoCount: number;
  };
}

