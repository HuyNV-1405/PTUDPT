import React, { useEffect, useState, useCallback, useRef } from 'react';
import api from '../api/client';
import { BaoCaoHoaDonNgay, HoaDon, InvoicesDashboardData } from '../types';
import {
  FileSpreadsheet,
  Download,
  RefreshCw,
  Search,
  Filter,
  Calendar,
  ArrowDownLeft,
  ArrowUpRight,
  CheckCircle2,
  Clock,
  Eye,
  X,
  Building2,
  Send
} from 'lucide-react';

interface InvoicesViewProps {
  onShowToast: (message: string, type?: 'success' | 'error') => void;
  canSyncEod: boolean;
}

function getTodayVnDate(): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Ho_Chi_Minh',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

export const InvoicesView: React.FC<InvoicesViewProps> = ({ onShowToast, canSyncEod }) => {
  const [data, setData] = useState<InvoicesDashboardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [syncingEod, setSyncingEod] = useState(false);
  const [exportingMode, setExportingMode] = useState<string | null>(null);

  const [ngayHoaDon, setNgayHoaDon] = useState<string>(getTodayVnDate());
  const [loaiHoaDon, setLoaiHoaDon] = useState<string>('ALL');
  const [maKho, setMaKho] = useState<string>('ALL');
  const [search, setSearch] = useState<string>('');
  const [selectedInvoice, setSelectedInvoice] = useState<HoaDon | null>(null);
  const toastRef = useRef(onShowToast);
  toastRef.current = onShowToast;
  const isFetchingRef = useRef(false);

  const fetchInvoices = useCallback(async (silent = false) => {
    if (isFetchingRef.current) return;
    isFetchingRef.current = true;
    if (!silent) setLoading(true);
    try {
      const res = await api.get('/invoices', {
        params: {
          ngayHoaDon: ngayHoaDon || 'ALL',
          loaiHoaDon,
          maKho,
          search: search.trim() || undefined,
        },
      });
      if (res.data?.data) {
        setData(res.data.data);
      }
    } catch (err: any) {
      if (!silent) {
        toastRef.current(err.response?.data?.message || 'Không thể tải dữ liệu hóa đơn', 'error');
      }
    } finally {
      isFetchingRef.current = false;
      if (!silent) setLoading(false);
    }
  }, [ngayHoaDon, loaiHoaDon, maKho, search]);

  useEffect(() => {
    fetchInvoices(false);
  }, [fetchInvoices]);

  useEffect(() => {
    const refreshIfVisible = () => {
      if (document.visibilityState === 'visible') {
        void fetchInvoices(true);
      }
    };
    const intervalId = window.setInterval(refreshIfVisible, 3500);
    window.addEventListener('focus', refreshIfVisible);
    document.addEventListener('visibilitychange', refreshIfVisible);
    return () => {
      window.clearInterval(intervalId);
      window.removeEventListener('focus', refreshIfVisible);
      document.removeEventListener('visibilitychange', refreshIfVisible);
    };
  }, [fetchInvoices]);

  useEffect(() => {
    const handleSiteChanged = () => {
      setMaKho('ALL');
      fetchInvoices();
    };
    window.addEventListener('wms:site-changed', handleSiteChanged);
    return () => window.removeEventListener('wms:site-changed', handleSiteChanged);
  }, [fetchInvoices]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setSelectedInvoice(null);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  const handleSyncEodNow = async () => {
    setSyncingEod(true);
    try {
      const targetDate = ngayHoaDon && ngayHoaDon !== 'ALL' ? ngayHoaDon : getTodayVnDate();
      await api.post('/invoices/sync-eod', { ngayBaoCao: targetDate });
      onShowToast(`Đã chốt & đồng bộ Hóa đơn ngày ${targetDate} qua Kafka thành công!`);
      await fetchInvoices();
    } catch (err: any) {
      onShowToast(err.response?.data?.message || 'Lỗi chốt & đồng bộ Hóa đơn qua Kafka', 'error');
    } finally {
      setSyncingEod(false);
    }
  };

  const handleExportCsv = async (mode: 'invoices' | 'daily-summary') => {
    setExportingMode(mode);
    try {
      const res = await api.get('/invoices/export-csv', {
        params: {
          mode,
          ngayHoaDon: ngayHoaDon || 'ALL',
          loaiHoaDon,
          maKho,
          search: search.trim() || undefined,
        },
        responseType: 'blob',
      });

      const disposition = res.headers['content-disposition'] || '';
      const match = disposition.match(/filename="?([^"]+)"?/i);
      const fallbackName =
        mode === 'daily-summary'
          ? `tong_hop_hoa_don_${ngayHoaDon || 'all'}.csv`
          : `hoa_don_${ngayHoaDon || 'all'}.csv`;
      const filename = match?.[1] || fallbackName;

      const blob = new Blob([res.data], { type: 'text/csv;charset=utf-8;' });
      const url = window.URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.setAttribute('download', filename);
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.URL.revokeObjectURL(url);

      onShowToast(`Đã xuất file CSV: ${filename}`);
    } catch (err: any) {
      onShowToast(err.response?.data?.message || 'Xuất file CSV thất bại', 'error');
    } finally {
      setExportingMode(null);
    }
  };

  const formatMoney = (amount: number) => `${Number(amount || 0).toLocaleString('vi-VN')} đ`;

  const formatDateTime = (iso?: string) => {
    if (!iso) return '—';
    return new Date(iso).toLocaleString('vi-VN', {
      timeZone: 'Asia/Ho_Chi_Minh',
      hour12: false,
    });
  };

  const isCentral = data?.isCentral ?? false;
  const overview = data?.overview || {
    tongSoHoaDon: 0,
    soHoaDonNhap: 0,
    tongTienNhap: 0,
    soHoaDonXuat: 0,
    tongTienXuat: 0,
    chenhLechThuChi: 0,
    chuaDongBoCount: 0,
  };
  const invoices = data?.invoices || [];
  const dailySummaries = data?.dailySummaries || [];

  return (
    <div className="space-y-6 animate-in fade-in duration-300">
      {/* Header Banner */}
      <div className="bg-white rounded-2xl p-6 border border-slate-200 shadow-xs flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="flex items-start gap-4">
          <div className="w-12 h-12 rounded-xl bg-red-50 border border-red-100 flex items-center justify-center shrink-0">
            <FileSpreadsheet className="w-6 h-6 text-red-600" />
          </div>
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <h2 className="text-lg font-bold text-slate-800">
                {isCentral
                  ? 'Hóa đơn Tổng hợp Cuối ngày (HN & HCM)'
                  : 'Hóa đơn Nhập / Xuất đã phê duyệt'}
              </h2>
              <span
                className={`px-2.5 py-0.5 text-[11px] font-bold rounded-full border ${
                  isCentral
                    ? 'bg-indigo-50 text-indigo-700 border-indigo-200'
                    : 'bg-emerald-50 text-emerald-700 border-emerald-200'
                }`}
              >
                {isCentral ? 'Kafka EOD Topic: wms.invoice.eod' : `Site cục bộ: ${data?.siteId || ''}`}
              </span>
            </div>
            <p className="text-xs text-slate-500 mt-1">
              {isCentral
                ? 'Site chính nhận bản tổng hợp hóa đơn cuối ngày của từng kho (KHO-HN, KHO-HCM) thông qua Apache Kafka — không đồng bộ đơn lẻ gây nghẽn.'
                : 'Tổng hợp đầy đủ các phiếu nhập kho & phiếu xuất kho đã được quản lý duyệt; tự động chốt đẩy lên Site chính lúc 00:00 (giờ Việt Nam) hoặc bấm chốt ngay qua Kafka.'}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {canSyncEod && (
            <button
              onClick={handleSyncEodNow}
              disabled={syncingEod}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-red-600 hover:bg-red-700 disabled:opacity-60 text-white text-xs font-bold shadow-sm shadow-red-600/20 transition-all cursor-pointer"
            >
              {syncingEod ? (
                <RefreshCw className="w-4 h-4 animate-spin" />
              ) : (
                <Send className="w-4 h-4" />
              )}
              <span>Chốt & Đồng bộ Hóa đơn ngay</span>
            </button>
          )}

          <button
            onClick={() => handleExportCsv('invoices')}
            disabled={exportingMode !== null}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white text-xs font-bold shadow-sm transition-all cursor-pointer"
          >
            <Download className="w-4 h-4" />
            <span>{exportingMode === 'invoices' ? 'Đang xuất...' : 'Xuất CSV Hóa đơn'}</span>
          </button>
        </div>
      </div>

      {/* KPI Summary Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white rounded-2xl p-5 border border-slate-200 shadow-xs">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-500">Tổng Hóa đơn (đã lọc)</span>
            <FileSpreadsheet className="w-4 h-4 text-slate-400" />
          </div>
          <p className="text-2xl font-extrabold text-slate-800 mt-2">{overview.tongSoHoaDon}</p>
          <p className="text-[11px] text-slate-500 mt-1">
            {overview.chuaDongBoCount > 0
              ? `${overview.chuaDongBoCount} hóa đơn chờ chốt EOD`
              : 'Tất cả đã chốt đồng bộ EOD'}
          </p>
        </div>

        <div className="bg-white rounded-2xl p-5 border border-slate-200 shadow-xs">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-500">Hóa đơn Nhập kho</span>
            <ArrowDownLeft className="w-4 h-4 text-sky-600" />
          </div>
          <p className="text-2xl font-extrabold text-sky-700 mt-2">{formatMoney(overview.tongTienNhap)}</p>
          <p className="text-[11px] text-slate-500 mt-1">{overview.soHoaDonNhap} phiếu nhập đã duyệt</p>
        </div>

        <div className="bg-white rounded-2xl p-5 border border-slate-200 shadow-xs">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-500">Hóa đơn Xuất kho</span>
            <ArrowUpRight className="w-4 h-4 text-emerald-600" />
          </div>
          <p className="text-2xl font-extrabold text-emerald-700 mt-2">{formatMoney(overview.tongTienXuat)}</p>
          <p className="text-[11px] text-slate-500 mt-1">{overview.soHoaDonXuat} phiếu xuất đã duyệt</p>
        </div>

        <div className="bg-white rounded-2xl p-5 border border-slate-200 shadow-xs">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-500">Chênh lệch Thu - Chi</span>
            <Building2 className="w-4 h-4 text-indigo-600" />
          </div>
          <p
            className={`text-2xl font-extrabold mt-2 ${
              overview.chenhLechThuChi >= 0 ? 'text-indigo-700' : 'text-rose-600'
            }`}
          >
            {overview.chenhLechThuChi >= 0 ? '+' : ''}
            {formatMoney(overview.chenhLechThuChi)}
          </p>
          <p className="text-[11px] text-slate-500 mt-1">Tổng tiền xuất - Tổng tiền nhập</p>
        </div>
      </div>

      {/* Bộ lọc dữ liệu */}
      <div className="bg-white rounded-2xl p-4 border border-slate-200 shadow-xs flex flex-wrap items-center gap-3">
        <div className="flex items-center gap-2 text-xs font-bold text-slate-600 mr-1">
          <Filter className="w-4 h-4 text-red-600" />
          <span>Bộ lọc:</span>
        </div>

        {/* Dropdown lọc Phiếu nhập / Phiếu xuất */}
        <select
          value={loaiHoaDon}
          onChange={(e) => setLoaiHoaDon(e.target.value)}
          className="px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 text-xs font-semibold text-slate-700 focus:outline-none focus:ring-2 focus:ring-red-500/20 focus:border-red-500"
        >
          <option value="ALL">Tất cả (Phiếu nhập & Phiếu xuất)</option>
          <option value="NHAP_KHO">Chỉ Phiếu nhập kho</option>
          <option value="XUAT_KHO">Chỉ Phiếu xuất kho</option>
        </select>

        {/* Dropdown lọc theo Kho (hiển thị ở Site chính) */}
        {isCentral && (
          <select
            value={maKho}
            onChange={(e) => setMaKho(e.target.value)}
            className="px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 text-xs font-semibold text-slate-700 focus:outline-none focus:ring-2 focus:ring-red-500/20 focus:border-red-500"
          >
            <option value="ALL">Cả 2 kho (HN & HCM)</option>
            <option value="KHO-HN">Kho Miền Bắc (KHO-HN)</option>
            <option value="KHO-HCM">Kho Miền Nam (KHO-HCM)</option>
          </select>
        )}

        {/* Bộ lọc ngày */}
        <div className="flex items-center gap-1.5">
          <div className="relative flex items-center">
            <Calendar className="w-3.5 h-3.5 text-slate-400 absolute left-3 pointer-events-none" />
            <input
              type="date"
              value={ngayHoaDon === 'ALL' ? '' : ngayHoaDon}
              onChange={(e) => setNgayHoaDon(e.target.value || 'ALL')}
              className="pl-8 pr-3 py-2 rounded-xl border border-slate-200 bg-slate-50 text-xs font-semibold text-slate-700 focus:outline-none focus:ring-2 focus:ring-red-500/20 focus:border-red-500"
            />
          </div>
          <button
            onClick={() => setNgayHoaDon(ngayHoaDon === 'ALL' ? getTodayVnDate() : 'ALL')}
            className={`px-3 py-2 rounded-xl border text-xs font-semibold transition-all cursor-pointer ${
              ngayHoaDon === 'ALL'
                ? 'bg-red-50 border-red-200 text-red-700'
                : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
            }`}
          >
            {ngayHoaDon === 'ALL' ? 'Đang xem tất cả ngày' : 'Xem tất cả ngày'}
          </button>
        </div>

        {/* Tìm kiếm */}
        <div className="relative flex-1 min-w-[200px]">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Tìm theo mã HĐ, mã phiếu, NCC hoặc khách hàng..."
            className="w-full pl-8 pr-3 py-2 rounded-xl border border-slate-200 bg-slate-50 text-xs text-slate-700 focus:outline-none focus:ring-2 focus:ring-red-500/20 focus:border-red-500"
          />
        </div>

        <button
          onClick={() => fetchInvoices(false)}
          className="p-2 rounded-xl border border-slate-200 text-slate-600 hover:bg-slate-50 cursor-pointer"
          title="Làm mới dữ liệu"
        >
          <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin text-red-600' : ''}`} />
        </button>
      </div>

      {/* Bảng Tổng hợp theo Ngày của từng Site */}
      <div className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-100 flex flex-wrap items-center justify-between gap-3 bg-slate-50/60">
          <div>
            <h3 className="text-sm font-bold text-slate-800">
              {isCentral
                ? 'Tổng hợp Hóa đơn theo Ngày của từng Site (Đồng bộ qua Kafka)'
                : 'Trạng thái Chốt sổ Hóa đơn theo Ngày tại Site'}
            </h3>
            <p className="text-[11px] text-slate-500 mt-0.5">
              Số liệu cộng dồn theo cặp (Kho, Ngày) — tự động ghi đè cập nhật chuẩn xác khi chốt lại trong ngày.
            </p>
          </div>
          <button
            onClick={() => handleExportCsv('daily-summary')}
            disabled={exportingMode !== null || dailySummaries.length === 0}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-emerald-200 bg-emerald-50 hover:bg-emerald-100 disabled:opacity-50 text-emerald-700 text-xs font-bold transition-all cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>{exportingMode === 'daily-summary' ? 'Đang xuất...' : 'Xuất CSV Tổng hợp Ngày'}</span>
          </button>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-100 text-[11px] font-bold uppercase text-slate-400 bg-white">
                <th className="py-3 px-4">Ngày Báo Cáo</th>
                <th className="py-3 px-4">Kho / Chi nhánh</th>
                <th className="py-3 px-4 text-center">HĐ Nhập</th>
                <th className="py-3 px-4 text-right">Tổng Tiền Nhập</th>
                <th className="py-3 px-4 text-center">HĐ Xuất</th>
                <th className="py-3 px-4 text-right">Tổng Tiền Xuất</th>
                <th className="py-3 px-4 text-right">Chênh Lệch Thu - Chi</th>
                <th className="py-3 px-4">Nguồn & Lần Chốt Cuối</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-xs">
              {dailySummaries.length === 0 ? (
                <tr>
                  <td colSpan={8} className="py-8 text-center text-slate-400">
                    {isCentral
                      ? 'Chưa có bản tổng hợp cuối ngày nào được đẩy về Site chính cho bộ lọc hiện tại. Hãy bấm "Chốt & Đồng bộ Hóa đơn ngay" để đồng bộ qua Kafka.'
                      : 'Chưa có kỳ chốt sổ nào cho ngày đang chọn. Bấm "Chốt & Đồng bộ Hóa đơn ngay" để đẩy lên Site chính.'}
                  </td>
                </tr>
              ) : (
                dailySummaries.map((s: BaoCaoHoaDonNgay) => (
                  <tr key={s.id} className="hover:bg-slate-50/80 transition-colors">
                    <td className="py-3 px-4 font-bold text-slate-800">{s.ngayBaoCao}</td>
                    <td className="py-3 px-4">
                      <span className="font-bold text-slate-700">{s.maKho}</span>
                      <div className="text-[11px] text-slate-400">{s.tenKho}</div>
                    </td>
                    <td className="py-3 px-4 text-center font-semibold text-sky-700">{s.soHoaDonNhap}</td>
                    <td className="py-3 px-4 text-right font-semibold text-sky-700">
                      {formatMoney(s.tongTienNhap)}
                    </td>
                    <td className="py-3 px-4 text-center font-semibold text-emerald-700">{s.soHoaDonXuat}</td>
                    <td className="py-3 px-4 text-right font-semibold text-emerald-700">
                      {formatMoney(s.tongTienXuat)}
                    </td>
                    <td
                      className={`py-3 px-4 text-right font-bold ${
                        s.chenhLechThuChi >= 0 ? 'text-indigo-700' : 'text-rose-600'
                      }`}
                    >
                      {s.chenhLechThuChi >= 0 ? '+' : ''}
                      {formatMoney(s.chenhLechThuChi)}
                    </td>
                    <td className="py-3 px-4">
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
                        <CheckCircle2 className="w-3 h-3" />
                        {s.nguonDongBo}
                      </span>
                      <div className="text-[10px] text-slate-400 mt-1">{formatDateTime(s.lanDongBoCuoi)}</div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Bảng Chi tiết Hóa đơn */}
      <div className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-100 flex items-center justify-between">
          <h3 className="text-sm font-bold text-slate-800">
            Danh sách Hóa đơn Chi tiết ({invoices.length})
          </h3>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-100 text-[11px] font-bold uppercase text-slate-400 bg-slate-50/50">
                <th className="py-3 px-4">Mã Hóa Đơn</th>
                <th className="py-3 px-4">Loại Hóa Đơn</th>
                <th className="py-3 px-4">Mã Phiếu Gốc</th>
                <th className="py-3 px-4">Kho</th>
                <th className="py-3 px-4">Ngày Duyệt</th>
                <th className="py-3 px-4">Đối tác (NCC / Khách)</th>
                <th className="py-3 px-4 text-right">Tổng Tiền</th>
                <th className="py-3 px-4 text-center">Đồng bộ EOD</th>
                <th className="py-3 px-4 text-center">Chi tiết</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-xs">
              {invoices.length === 0 ? (
                <tr>
                  <td colSpan={9} className="py-10 text-center text-slate-400">
                    {loading
                      ? 'Đang tải danh sách hóa đơn...'
                      : 'Không có hóa đơn đã phê duyệt nào khớp với bộ lọc hiện tại.'}
                  </td>
                </tr>
              ) : (
                invoices.map((inv) => {
                  const isImport = inv.loaiHoaDon === 'NHAP_KHO';
                  return (
                    <tr key={inv.id} className="hover:bg-slate-50 transition-colors">
                      <td className="py-3.5 px-4 font-bold text-slate-800">{inv.maHD}</td>
                      <td className="py-3.5 px-4">
                        <span
                          className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-bold border ${
                            isImport
                              ? 'bg-sky-50 text-sky-700 border-sky-200'
                              : 'bg-emerald-50 text-emerald-700 border-emerald-200'
                          }`}
                        >
                          {isImport ? (
                            <ArrowDownLeft className="w-3 h-3" />
                          ) : (
                            <ArrowUpRight className="w-3 h-3" />
                          )}
                          {isImport ? 'Phiếu nhập' : 'Phiếu xuất'}
                        </span>
                      </td>
                      <td className="py-3.5 px-4 font-mono text-slate-600">{inv.maPhieuGoc}</td>
                      <td className="py-3.5 px-4 font-semibold text-slate-700">{inv.maKho}</td>
                      <td className="py-3.5 px-4 text-slate-600">
                        <div>{inv.ngayHoaDon}</div>
                        <div className="text-[10px] text-slate-400">{formatDateTime(inv.ngayDuyet)}</div>
                      </td>
                      <td className="py-3.5 px-4 text-slate-700 font-medium">{inv.doiTac}</td>
                      <td
                        className={`py-3.5 px-4 text-right font-bold ${
                          isImport ? 'text-sky-700' : 'text-emerald-700'
                        }`}
                      >
                        {formatMoney(inv.tongTien)}
                      </td>
                      <td className="py-3.5 px-4 text-center">
                        {inv.daDongBo ? (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
                            <CheckCircle2 className="w-3 h-3" />
                            Đã đồng bộ
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-50 text-amber-700 border border-amber-200">
                            <Clock className="w-3 h-3" />
                            Chờ chốt EOD
                          </span>
                        )}
                      </td>
                      <td className="py-3.5 px-4 text-center">
                        <button
                          onClick={() => setSelectedInvoice(inv)}
                          className="p-1.5 rounded-lg border border-slate-200 text-slate-600 hover:text-red-600 hover:border-red-200 hover:bg-red-50 transition-colors cursor-pointer"
                          title="Xem chi tiết hóa đơn"
                        >
                          <Eye className="w-4 h-4" />
                        </button>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Modal Chi tiết Hóa đơn */}
      {selectedInvoice && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl w-full max-w-3xl shadow-2xl border border-slate-200 overflow-hidden animate-in zoom-in-95 duration-200">
            <div className="px-6 py-4 bg-red-600 text-white flex items-center justify-between">
              <div>
                <h3 className="text-base font-bold">
                  Chi tiết Hóa đơn: {selectedInvoice.maHD}
                </h3>
                <p className="text-xs text-red-100 mt-0.5">
                  Phiếu gốc: {selectedInvoice.maPhieuGoc} | {selectedInvoice.tenKho} ({selectedInvoice.maKho})
                </p>
              </div>
              <button
                onClick={() => setSelectedInvoice(null)}
                className="p-1.5 rounded-lg hover:bg-white/15 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-6 space-y-4 max-h-[75vh] overflow-y-auto">
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 bg-slate-50 p-4 rounded-xl border border-slate-200 text-xs">
                <div>
                  <span className="text-slate-400 block">Loại hóa đơn</span>
                  <span className="font-bold text-slate-800">
                    {selectedInvoice.loaiHoaDon === 'NHAP_KHO' ? 'Phiếu nhập kho' : 'Phiếu xuất kho'}
                  </span>
                </div>
                <div>
                  <span className="text-slate-400 block">Đối tác</span>
                  <span className="font-bold text-slate-800">{selectedInvoice.doiTac}</span>
                </div>
                <div>
                  <span className="text-slate-400 block">Thời gian phê duyệt</span>
                  <span className="font-bold text-slate-800">{formatDateTime(selectedInvoice.ngayDuyet)}</span>
                </div>
                <div>
                  <span className="text-slate-400 block">Người lập phiếu</span>
                  <span className="font-semibold text-slate-700">{selectedInvoice.nguoiLapTen}</span>
                </div>
                <div>
                  <span className="text-slate-400 block">Quản lý phê duyệt</span>
                  <span className="font-semibold text-slate-700">{selectedInvoice.nguoiDuyetTen}</span>
                </div>
                <div>
                  <span className="text-slate-400 block">Tổng giá trị</span>
                  <span className="font-extrabold text-red-600">{formatMoney(selectedInvoice.tongTien)}</span>
                </div>
              </div>

              <div className="border border-slate-200 rounded-xl overflow-hidden">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 border-b border-slate-200 text-[11px] uppercase text-slate-500 font-bold">
                    <tr>
                      <th className="py-2.5 px-3">Mã HH</th>
                      <th className="py-2.5 px-3">Tên Hàng hóa</th>
                      <th className="py-2.5 px-3">Vị trí ô</th>
                      <th className="py-2.5 px-3 text-right">Số lượng</th>
                      <th className="py-2.5 px-3 text-right">Đơn giá</th>
                      <th className="py-2.5 px-3 text-right">Thành tiền</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {(selectedInvoice.chiTietItems || []).map((item, idx) => (
                      <tr key={idx}>
                        <td className="py-2.5 px-3 font-mono font-semibold text-slate-700">{item.maHH}</td>
                        <td className="py-2.5 px-3 text-slate-800">
                          {item.tenHH} <span className="text-slate-400">({item.donViTinh})</span>
                        </td>
                        <td className="py-2.5 px-3 text-slate-500">{item.maViTri}</td>
                        <td className="py-2.5 px-3 text-right font-bold">{item.soLuong}</td>
                        <td className="py-2.5 px-3 text-right">{formatMoney(item.donGia)}</td>
                        <td className="py-2.5 px-3 text-right font-bold text-slate-800">
                          {formatMoney(item.thanhTien)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="px-6 py-4 bg-slate-50 border-t border-slate-200 flex justify-end">
              <button
                onClick={() => setSelectedInvoice(null)}
                className="px-4 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-100 text-xs font-bold text-slate-700 cursor-pointer"
              >
                Đóng (Esc)
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
