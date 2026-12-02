import React, { useState, useEffect } from 'react';
import { Kho, Product, ViTriLuuTru, TonKhoItem } from '../types';
import {
  ArrowLeftRight,
  Plus,
  CheckCircle2,
  XCircle,
  Clock,
  FileText,
  ShieldCheck,
  MapPin,
  ArrowRight,
  X,
  Edit2,
} from 'lucide-react';

interface TransfersViewProps {
  transfers: any[];
  warehouses: Kho[];
  products: Product[];
  locations: ViTriLuuTru[];
  inventory?: TonKhoItem[];
  onCreateTransfer: (data: any) => Promise<void>;
  onApproveTransfer: (id: string) => Promise<void>;
  onRejectTransfer?: (id: string, lyDo?: string) => Promise<void>;
  onUpdateTransfer?: (id: string, data: any) => Promise<void>;
  canApprove: boolean;
}

export const TransfersView: React.FC<TransfersViewProps> = ({
  transfers,
  warehouses,
  products,
  locations,
  inventory = [],
  onCreateTransfer,
  onApproveTransfer,
  onRejectTransfer,
  onUpdateTransfer,
  canApprove,
}) => {
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [editingTransferId, setEditingTransferId] = useState<string | null>(null);
  const [editingTransferCode, setEditingTransferCode] = useState<string | null>(null);
  const [loadingId, setLoadingId] = useState<string | null>(null);

  const [khoDiId, setKhoDiId] = useState('');
  const [viTriDiId, setViTriDiId] = useState('');
  const [khoDenId, setKhoDenId] = useState('');
  const [viTriDenId, setViTriDenId] = useState('');
  const [hangHoaId, setHangHoaId] = useState('');
  const [slChuyen, setSlChuyen] = useState(1);
  const [ghiChu, setGhiChu] = useState('Điều chuyển hàng hóa');

  const khoDi = warehouses.find((w) => w.id === khoDiId);
  const khoDen = warehouses.find((w) => w.id === khoDenId);

  // Danh sách ô theo Kho Đi và Kho Đến đã chọn
  const sourceSlots = locations.filter((l) => !khoDiId || l.khoId === khoDiId);
  const destSlots = locations.filter(
    (l) => (!khoDenId || l.khoId === khoDenId) && l.id !== viTriDiId
  );

  const isPositionsSelected = Boolean(
    khoDiId && viTriDiId && khoDenId && viTriDenId && viTriDiId !== viTriDenId
  );

  // Tồn kho của các sản phẩm đang nằm trong chính ô Vị Trí Đi đã chọn
  const stocksInSelectedSourceSlot = (inventory || []).filter(
    (inv) => inv.viTriId === viTriDiId && (!khoDiId || inv.khoId === khoDiId)
  );

  // Hàng hóa đang chọn & tồn kho của nó tại ô đi
  const selectedProduct = products.find((p) => p.id === hangHoaId);
  const donViTinh = selectedProduct?.donViTinh || 'SP';
  const selectedSourceStock = stocksInSelectedSourceSlot.find(
    (inv) => inv.hangHoaId === hangHoaId
  );
  const selectedDestLoc = locations.find((l) => l.id === viTriDenId);

  // Close modals on Escape key
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setShowCreateModal(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  const pickDefaultProductForSlot = (slotId: string, sourceKhoId: string) => {
    const stocksInSlot = (inventory || []).filter(
      (inv) =>
        inv.viTriId === slotId &&
        (!sourceKhoId || inv.khoId === sourceKhoId) &&
        inv.soLuongKhaDung > 0
    );
    if (stocksInSlot.length > 0) {
      setHangHoaId(stocksInSlot[0].hangHoaId);
      setSlChuyen(Math.min(5, stocksInSlot[0].soLuongKhaDung));
    } else {
      setHangHoaId('');
      setSlChuyen(1);
    }
  };

  const handleOpenModal = () => {
    setEditingTransferId(null);
    setEditingTransferCode(null);
    setShowCreateModal(true);

    // Nếu hệ thống chỉ có 1 kho (Node HN hoặc Node HCM), chọn sẵn kho đó nhưng vẫn bắt buộc chọn ô đi/đến trước
    const singleWhId = warehouses.length === 1 ? warehouses[0].id : '';
    setKhoDiId(singleWhId);
    setKhoDenId(singleWhId);
    setViTriDiId('');
    setViTriDenId('');
    setHangHoaId('');
    setSlChuyen(1);
    setGhiChu('Điều chuyển hàng hóa');
  };

  const handleOpenEditModal = (t: any) => {
    const item = t.chiTiet?.[0];
    if (!item) return;

    setEditingTransferId(t.id);
    setEditingTransferCode(t.maPC);
    setKhoDiId(t.khoNguonId || item.viTriDi?.khoId || '');
    setKhoDenId(t.khoDichId || item.viTriDen?.khoId || '');
    setViTriDiId(item.viTriDiId);
    setViTriDenId(item.viTriDenId);
    setHangHoaId(item.hangHoaId);
    setSlChuyen(item.slChuyen);
    setGhiChu(item.ghiChu || t.ghiChu || 'Điều chuyển hàng hóa');
    setShowCreateModal(true);
  };

  const handleKhoDiChange = (newKhoId: string) => {
    setKhoDiId(newKhoId);
    setViTriDiId('');
    setHangHoaId('');
    setSlChuyen(1);
  };

  const handleViTriDiChange = (newSlotId: string) => {
    setViTriDiId(newSlotId);
    if (newSlotId && newSlotId === viTriDenId) {
      setViTriDenId('');
    }
    if (newSlotId && khoDenId && viTriDenId && newSlotId !== viTriDenId) {
      pickDefaultProductForSlot(newSlotId, khoDiId);
    } else {
      setHangHoaId('');
      setSlChuyen(1);
    }
  };

  const handleKhoDenChange = (newKhoId: string) => {
    setKhoDenId(newKhoId);
    setViTriDenId('');
  };

  const handleViTriDenChange = (newSlotId: string) => {
    setViTriDenId(newSlotId);
    if (khoDiId && viTriDiId && newSlotId && newSlotId !== viTriDiId && !hangHoaId) {
      pickDefaultProductForSlot(viTriDiId, khoDiId);
    }
  };

  const handleProductChange = (newProductId: string) => {
    setHangHoaId(newProductId);
    const slotStock = stocksInSelectedSourceSlot.find((inv) => inv.hangHoaId === newProductId);
    if (slotStock && slotStock.soLuongKhaDung > 0) {
      setSlChuyen(Math.min(5, slotStock.soLuongKhaDung));
    } else {
      setSlChuyen(1);
    }
  };

  const handleQtyChange = (newQty: number) => {
    const qty = Math.max(1, newQty);
    setSlChuyen(qty);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!khoDiId || !viTriDiId) {
      alert('Vui lòng chọn Kho đi và Vị trí đi (nơi lấy hàng ra)');
      return;
    }
    if (!khoDenId || !viTriDenId) {
      alert('Vui lòng chọn Kho đến và Vị trí đến (nơi cất hàng vào)');
      return;
    }
    if (viTriDiId === viTriDenId) {
      alert('Vị trí đi và Vị trí đến phải khác nhau!');
      return;
    }
    if (!hangHoaId) {
      alert('Vui lòng chọn hàng hóa cần chuyển');
      return;
    }
    if (slChuyen <= 0) {
      alert('Số lượng chuyển phải lớn hơn 0');
      return;
    }

    // Kiểm tra hàng hóa tồn tại đủ tại vị trí đi
    const sourceStock = (inventory || []).find(
      (inv) =>
        inv.hangHoaId === hangHoaId &&
        inv.viTriId === viTriDiId &&
        inv.khoId === khoDiId
    );

    if (!sourceStock || sourceStock.soLuongKhaDung < slChuyen) {
      alert(
        `Không thể chuyển: Vị trí xuất đi chỉ có ${sourceStock?.soLuongKhaDung || 0} sản phẩm khả dụng, không đủ để chuyển ${slChuyen} sản phẩm!`
      );
      return;
    }

    // Kiểm tra ràng buộc sức chứa vị trí đích
    const destLoc = locations.find((l) => l.id === viTriDenId);
    if (destLoc) {
      const remaining = Math.max(0, destLoc.sucChua - (destLoc.currentStoredQty || 0));
      if (slChuyen > remaining) {
        alert(
          `Không thể chuyển: Vị trí đích "${destLoc.maViTri}" chỉ còn trống ${remaining}/${destLoc.sucChua} sản phẩm. Số lượng chuyển (${slChuyen}) vượt quá hạn mức chứa!`
        );
        return;
      }
    }

    try {
      const payload = {
        khoNguonId: khoDiId,
        khoDichId: khoDenId,
        ghiChu,
        items: [
          {
            hangHoaId,
            viTriDiId,
            viTriDenId,
            slChuyen,
            ghiChu,
          },
        ],
      };

      if (editingTransferId) {
        if (onUpdateTransfer) {
          await onUpdateTransfer(editingTransferId, payload);
        }
      } else {
        await onCreateTransfer(payload);
      }

      setShowCreateModal(false);
      setEditingTransferId(null);
      setEditingTransferCode(null);
      setGhiChu('Điều chuyển hàng hóa');
    } catch (err: any) {
      alert(err.response?.data?.message || err.message || 'Lỗi khi lưu phiếu chuyển vị trí');
    }
  };

  const handleApprove = async (id: string) => {
    if (!confirm('Xác nhận PHÊ DUYỆT điều chuyển vị trí? Hệ thống sẽ kích hoạt Database Transaction để: Trừ tồn kho tại Vị trí đi và Cộng tồn kho tại Vị trí đến.')) {
      return;
    }
    setLoadingId(id);
    try {
      await onApproveTransfer(id);
    } catch (err: any) {
      alert(err.response?.data?.message || err.message || 'Lỗi khi duyệt phiếu chuyển');
    } finally {
      setLoadingId(null);
    }
  };

  const handleReject = async (id: string) => {
    const lyDo = prompt('Nhập lý do từ chối phiếu chuyển vị trí:');
    if (lyDo === null) return;
    setLoadingId(id);
    try {
      if (onRejectTransfer) {
        await onRejectTransfer(id, lyDo);
      }
    } catch (err: any) {
      alert(err.response?.data?.message || err.message || 'Lỗi khi từ chối phiếu chuyển');
    } finally {
      setLoadingId(null);
    }
  };

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-white p-4 rounded-xl border border-slate-200 shadow-sm">
        <div className="flex items-center gap-3">
          <div className="p-2.5 bg-red-50 text-red-600 rounded-lg">
            <ArrowLeftRight className="w-5 h-5" />
          </div>
          <div>
            <h2 className="font-bold text-slate-800 text-lg">Phiếu Chuyển Vị Trí Hàng Hóa</h2>
          </div>
        </div>

        <button
          onClick={handleOpenModal}
          className="flex items-center gap-2 bg-red-600 hover:bg-red-700 text-white px-4 py-2 rounded-lg text-sm font-semibold transition-colors shadow-sm cursor-pointer"
        >
          <Plus className="w-4 h-4" />
          <span>Lập Phiếu Chuyển Vị Trí</span>
        </button>
      </div>

      {/* Transfers Table */}
      <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 text-slate-600 font-semibold uppercase tracking-wider border-b border-slate-200">
              <tr>
                <th className="p-3.5">Mã Phiếu</th>
                <th className="p-3.5">Mặt Hàng Chuyển</th>
                <th className="p-3.5 text-center">Vị Trí Đi (Ô Nguồn)</th>
                <th className="p-3.5 text-center">Vị Trí Đến (Ô Đích)</th>
                <th className="p-3.5 text-center">SL Chuyển</th>
                <th className="p-3.5">Người Lập</th>
                <th className="p-3.5 text-center">Trạng Thái</th>
                <th className="p-3.5 text-center min-w-[210px]">Thao Tác</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {transfers.length === 0 ? (
                <tr>
                  <td colSpan={8} className="p-8 text-center text-slate-400">
                    Chưa có phiếu chuyển vị trí nào được tạo
                  </td>
                </tr>
              ) : (
                transfers.map((t) => {
                  const firstItem = t.chiTiet?.[0];
                  return (
                    <tr key={t.id} className="hover:bg-slate-50">
                      <td className="p-3.5 font-bold text-slate-800 flex items-center gap-2">
                        <FileText className="w-4 h-4 text-red-600" />
                        <span>{t.maPC}</span>
                      </td>
                      <td className="p-3.5 font-semibold text-slate-800">
                        {firstItem?.hangHoa?.tenHH || 'Nhiều mặt hàng'}
                      </td>
                      <td className="p-3.5 text-center">
                        <span className="font-mono bg-rose-50 text-rose-700 font-bold px-2 py-0.5 rounded border border-rose-200">
                          {firstItem?.viTriDi?.maViTri || '---'}
                        </span>
                      </td>
                      <td className="p-3.5 text-center">
                        <span className="font-mono bg-emerald-50 text-emerald-700 font-bold px-2 py-0.5 rounded border border-emerald-200">
                          {firstItem?.viTriDen?.maViTri || '---'}
                        </span>
                      </td>
                      <td className="p-3.5 text-center font-bold text-slate-900 text-sm">
                        {firstItem?.slChuyen || 0}
                      </td>
                      <td className="p-3.5 text-slate-600">
                        <div>{t.nguoiLap?.hoTen}</div>
                        <div className="text-[10px] text-slate-400">
                          {new Date(t.ngayLap).toLocaleDateString('vi-VN')}
                        </div>
                      </td>
                      <td className="p-3.5 text-center">
                        {t.trangThai === 'APPROVED' ? (
                          <span className="inline-flex items-center gap-1 text-[11px] font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-full">
                            <CheckCircle2 className="w-3 h-3" /> Đã hoàn tất chuyển
                          </span>
                        ) : t.trangThai === 'REJECTED' ? (
                          <span className="inline-flex items-center gap-1 text-[11px] font-bold text-rose-700 bg-rose-50 border border-rose-200 px-2 py-0.5 rounded-full">
                            <XCircle className="w-3 h-3" /> Từ chối
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-[11px] font-bold text-amber-700 bg-amber-50 border border-amber-200 px-2 py-0.5 rounded-full animate-pulse">
                            <Clock className="w-3 h-3" /> Chờ phê duyệt
                          </span>
                        )}
                      </td>
                      <td className="p-3.5 text-center">
                        {t.trangThai === 'PENDING' ? (
                          <div className="flex items-center justify-center gap-1.5 flex-wrap">
                            {/* Nút 1: Duyệt */}
                            {canApprove && (
                              <button
                                onClick={() => handleApprove(t.id)}
                                disabled={loadingId === t.id}
                                className="px-2.5 py-1 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white rounded-md font-semibold transition-colors flex items-center gap-1 shadow-xs cursor-pointer text-xs"
                                title="Phê duyệt điều chuyển (Trừ ô nguồn, cộng ô đích)"
                              >
                                <ShieldCheck className="w-3.5 h-3.5" />
                                <span>{loadingId === t.id ? '...' : 'Duyệt'}</span>
                              </button>
                            )}

                            {/* Nút 2: Từ chối */}
                            {canApprove && (
                              <button
                                onClick={() => handleReject(t.id)}
                                disabled={loadingId === t.id}
                                className="px-2.5 py-1 bg-rose-50 hover:bg-rose-100 disabled:opacity-50 text-rose-700 border border-rose-200 rounded-md font-semibold transition-colors flex items-center gap-1 shadow-xs cursor-pointer text-xs"
                                title="Từ chối yêu cầu chuyển vị trí này"
                              >
                                <XCircle className="w-3.5 h-3.5" />
                                <span>Từ chối</span>
                              </button>
                            )}

                            {/* Nút 3: Sửa */}
                            <button
                              onClick={() => handleOpenEditModal(t)}
                              disabled={loadingId === t.id}
                              className="px-2.5 py-1 bg-blue-50 hover:bg-blue-100 disabled:opacity-50 text-blue-700 border border-blue-200 rounded-md font-semibold transition-colors flex items-center gap-1 shadow-xs cursor-pointer text-xs"
                              title="Chỉnh sửa thông tin phiếu chuyển vị trí"
                            >
                              <Edit2 className="w-3.5 h-3.5" />
                              <span>Sửa</span>
                            </button>
                          </div>
                        ) : t.trangThai === 'APPROVED' ? (
                          <span className="inline-flex items-center gap-1 text-slate-400 font-medium text-xs">
                            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500" /> Đã ghi sổ
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-rose-500 font-medium text-xs">
                            <XCircle className="w-3.5 h-3.5 text-rose-500" /> Đã từ chối
                          </span>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Create Modal */}
      {showCreateModal && (
        <div
          onClick={(e) => {
            if (e.target === e.currentTarget) setShowCreateModal(false);
          }}
          className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 overflow-y-auto"
        >
          <div className="bg-white rounded-2xl w-full max-w-lg shadow-2xl overflow-hidden border border-slate-200 flex flex-col max-h-[90vh] my-auto animate-in fade-in zoom-in-95 duration-200">
            <div className="px-6 py-4 bg-gradient-to-r from-red-600 to-rose-700 text-white flex items-center justify-between shrink-0 shadow-sm">
              <div>
                <h3 className="font-bold text-white text-base flex items-center gap-2">
                  <ArrowLeftRight className="w-4 h-4 text-white" />
                  <span>
                    {editingTransferId
                      ? `Chỉnh Sửa Phiếu Chuyển Vị Trí (${editingTransferCode})`
                      : 'Lập Phiếu Chuyển Vị Trí Hàng Hóa'}
                  </span>
                </h3>
                <p className="text-[11px] text-red-100 mt-0.5">
                  {khoDi && khoDen
                    ? `Từ ${khoDi.maKho} → ${khoDen.maKho}`
                    : 'Bước 1: Chọn Kho & Vị trí đi/đến • Bước 2: Chọn Hàng hóa cần chuyển'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowCreateModal(false)}
                title="Đóng cửa sổ (Phím Esc)"
                className="w-8 h-8 flex items-center justify-center rounded-lg bg-white/20 hover:bg-black/20 text-white font-bold transition-all cursor-pointer shadow-sm"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSave} className="flex flex-col flex-1 min-h-0 overflow-hidden">
              <div className="p-6 space-y-4 text-xs overflow-y-auto flex-1">
                {/* Bước 1: Chọn Kho & Vị trí Đi / Đến trước */}
                <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-xl space-y-3">
                  <div className="flex items-center justify-between text-slate-700 font-bold">
                    <span>1. Chọn Kho & Vị Trí Đi / Vị Trí Đến *</span>
                    <ArrowRight className="w-4 h-4 text-red-600" />
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {/* Cột trái: Kho đi & Vị trí đi */}
                    <div className="space-y-2 p-2.5 bg-white rounded-lg border border-rose-200">
                      <label className="block font-semibold text-rose-700">Kho & Vị Trí Đi (Lấy Hàng Ra) *</label>
                      <select
                        value={khoDiId}
                        onChange={(e) => handleKhoDiChange(e.target.value)}
                        className="w-full p-2 border border-rose-200 bg-rose-50/40 rounded-lg text-xs font-semibold text-slate-800 focus:ring-2 focus:ring-red-500"
                      >
                        <option value="">-- Chọn kho nguồn --</option>
                        {warehouses.map((w) => (
                          <option key={w.id} value={w.id}>
                            {w.maKho} - {w.tenKho}
                          </option>
                        ))}
                      </select>

                      <select
                        value={viTriDiId}
                        disabled={!khoDiId}
                        onChange={(e) => handleViTriDiChange(e.target.value)}
                        className="w-full p-2 border border-rose-300 bg-rose-50/60 disabled:bg-slate-100 disabled:text-slate-400 rounded-lg font-mono text-xs font-semibold text-slate-800 focus:ring-2 focus:ring-red-500"
                      >
                        <option value="">-- Chọn ô lưu trữ đi --</option>
                        {sourceSlots.map((loc) => (
                          <option key={loc.id} value={loc.id}>
                            {loc.maViTri} ({loc.khuVuc?.tenKhuVuc || 'Khu chung'})
                          </option>
                        ))}
                      </select>
                    </div>

                    {/* Cột phải: Kho đến & Vị trí đến */}
                    <div className="space-y-2 p-2.5 bg-white rounded-lg border border-emerald-200">
                      <div className="flex items-center justify-between">
                        <label className="block font-semibold text-emerald-700">Kho & Vị Trí Đến (Cất Hàng Vào) *</label>
                        {selectedDestLoc && (
                          <span className="text-[10px] font-bold text-emerald-700 bg-emerald-50 px-1.5 py-0.5 rounded border border-emerald-200">
                            Trống: {Math.max(0, selectedDestLoc.sucChua - (selectedDestLoc.currentStoredQty || 0))}/{selectedDestLoc.sucChua}
                          </span>
                        )}
                      </div>
                      <select
                        value={khoDenId}
                        onChange={(e) => handleKhoDenChange(e.target.value)}
                        className="w-full p-2 border border-emerald-200 bg-emerald-50/40 rounded-lg text-xs font-semibold text-slate-800 focus:ring-2 focus:ring-emerald-500"
                      >
                        <option value="">-- Chọn kho đích --</option>
                        {warehouses.map((w) => (
                          <option key={w.id} value={w.id}>
                            {w.maKho} - {w.tenKho}
                          </option>
                        ))}
                      </select>

                      <select
                        value={viTriDenId}
                        disabled={!khoDenId}
                        onChange={(e) => handleViTriDenChange(e.target.value)}
                        className="w-full p-2 border border-emerald-300 bg-emerald-50/60 disabled:bg-slate-100 disabled:text-slate-400 rounded-lg font-mono text-xs font-semibold text-slate-800 focus:ring-2 focus:ring-emerald-500"
                      >
                        <option value="">-- Chọn ô lưu trữ đến --</option>
                        {destSlots.map((l) => {
                          const remaining = Math.max(0, l.sucChua - (l.currentStoredQty || 0));
                          const isNotEnough = remaining < slChuyen;
                          return (
                            <option
                              key={l.id}
                              value={l.id}
                              disabled={isNotEnough}
                              className={isNotEnough ? 'text-slate-400 bg-slate-100' : ''}
                            >
                              {l.maViTri} (Trống: {remaining}/{l.sucChua}{isNotEnough ? ' - Hết chỗ' : ''})
                            </option>
                          );
                        })}
                      </select>
                    </div>
                  </div>
                </div>

                {/* Bước 2: Chọn Hàng Hóa Cần Chuyển (chỉ mở sau khi đã chọn đủ ô đi và ô đến) */}
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    2. Chọn Hàng Hóa Cần Chuyển *
                  </label>
                  <select
                    value={hangHoaId}
                    disabled={!isPositionsSelected}
                    onChange={(e) => handleProductChange(e.target.value)}
                    className="w-full p-2.5 border border-slate-300 rounded-lg font-medium text-slate-800 disabled:bg-slate-100 disabled:text-slate-400 disabled:cursor-not-allowed focus:ring-2 focus:ring-red-500"
                  >
                    {!isPositionsSelected ? (
                      <option value="">-- Vui lòng chọn Kho & Vị Trí Đi / Đến trước --</option>
                    ) : (
                      <>
                        <option value="">-- Chọn sản phẩm trong ô lưu trữ --</option>
                        {products.map((p) => {
                          const stockInSlot = stocksInSelectedSourceSlot.find(
                            (inv) => inv.hangHoaId === p.id
                          );
                          const qtyInSlot = stockInSlot?.soLuongTon || 0;
                          const availInSlot = stockInSlot?.soLuongKhaDung || 0;
                          return (
                            <option key={p.id} value={p.id}>
                              {p.maHH} - {p.tenHH} (Tồn tại ô này: {qtyInSlot} {p.donViTinh} | Khả dụng: {availInSlot})
                            </option>
                          );
                        })}
                      </>
                    )}
                  </select>

                  {isPositionsSelected && hangHoaId && (!selectedSourceStock || selectedSourceStock.soLuongKhaDung <= 0) && (
                    <div className="mt-2 p-2 bg-rose-50 border border-rose-200 rounded-lg text-[11px] text-rose-700 flex items-start gap-1.5">
                      <span className="shrink-0">❌</span>
                      <span>
                        Ô lưu trữ đang chọn hiện có <b>0 {donViTinh}</b> khả dụng cho sản phẩm <b>{selectedProduct?.tenHH}</b>. Vui lòng chọn sản phẩm khác có hàng trong ô này.
                      </span>
                    </div>
                  )}
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label className="block font-semibold text-slate-700">3. Số Lượng Chuyển *</label>
                      {selectedSourceStock && selectedSourceStock.soLuongKhaDung > 0 && (
                        <button
                          type="button"
                          onClick={() => setSlChuyen(selectedSourceStock.soLuongKhaDung)}
                          className="text-[10px] text-red-600 hover:text-red-700 font-semibold cursor-pointer underline"
                          title="Lấy toàn bộ số lượng tại ô này"
                        >
                          Tối đa ({selectedSourceStock.soLuongKhaDung})
                        </button>
                      )}
                    </div>
                    <input
                      type="number"
                      min={1}
                      max={selectedSourceStock?.soLuongKhaDung || 9999}
                      disabled={!isPositionsSelected || !hangHoaId}
                      value={slChuyen}
                      onChange={(e) => handleQtyChange(parseInt(e.target.value) || 1)}
                      className="w-full p-2.5 border border-slate-300 rounded-lg font-bold text-center text-sm disabled:bg-slate-100 focus:ring-2 focus:ring-red-500"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">Lý Do / Ghi Chú</label>
                    <input
                      type="text"
                      value={ghiChu}
                      onChange={(e) => setGhiChu(e.target.value)}
                      placeholder="VD: Sắp xếp lại kệ, tối ưu không gian..."
                      className="w-full p-2.5 border border-slate-300 rounded-lg focus:ring-2 focus:ring-red-500"
                    />
                  </div>
                </div>
              </div>

              <div className="px-6 py-3.5 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-3 shrink-0">
                <button
                  type="button"
                  onClick={() => setShowCreateModal(false)}
                  className="px-4 py-2 border border-slate-300 rounded-lg font-semibold text-slate-700 hover:bg-slate-100 transition-colors cursor-pointer"
                >
                  Hủy (Esc)
                </button>
                <button
                  type="submit"
                  disabled={
                    !isPositionsSelected ||
                    !hangHoaId ||
                    !selectedSourceStock ||
                    selectedSourceStock.soLuongKhaDung < slChuyen
                  }
                  className="px-5 py-2 bg-red-600 hover:bg-red-700 disabled:bg-slate-300 disabled:cursor-not-allowed text-white rounded-lg font-semibold shadow-sm transition-colors cursor-pointer"
                >
                  {editingTransferId ? 'Lưu Thay Đổi' : 'Tạo Phiếu Chuyển Vị Trí'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
