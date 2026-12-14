import { Role } from '@prisma/client';
import prisma from '../config/prisma';
import type { AuthenticatedUser } from '../middlewares/auth.middleware';

export function createForbiddenError(message: string): Error & { statusCode: number } {
  const err = new Error(message) as Error & { statusCode: number };
  err.statusCode = 403;
  return err;
}

/**
 * Trả về mã chi nhánh giới hạn của người dùng (ví dụ: 'KHO-HN', 'KHO-HCM').
 * Tài khoản ADMIN luôn trả về null (có quyền truy cập toàn bộ các kho).
 */
export function getUserBranchCode(
  user?: Pick<AuthenticatedUser, 'role' | 'maChiNhanh' | 'username'>
): string | null {
  if (!user || user.role === Role.ADMIN) {
    return null;
  }

  const branch = user.maChiNhanh?.trim();
  if (branch && branch.toUpperCase() !== 'CENTRAL') {
    return branch;
  }

  const uname = (user.username || '').toLowerCase();
  if (uname.includes('hn')) return 'KHO-HN';
  if (uname.includes('hcm')) return 'KHO-HCM';

  return null;
}

/**
 * Xác định khoId hợp lệ theo chi nhánh của người dùng.
 * Nếu user thuộc chi nhánh và gửi khoId của chi nhánh khác -> ném lỗi 403.
 */
export async function resolveScopedKhoId(
  branchCode: string | null,
  requestedKhoId?: string
): Promise<string | undefined> {
  if (!branchCode) {
    return requestedKhoId || undefined;
  }

  const kho = await prisma.kho.findUnique({
    where: { maKho: branchCode },
    select: { id: true, maKho: true },
  });

  if (!kho) {
    throw createForbiddenError(`Không tìm thấy kho thuộc chi nhánh ${branchCode}`);
  }

  if (requestedKhoId && requestedKhoId !== kho.id) {
    throw createForbiddenError('Bạn không có quyền truy cập dữ liệu của chi nhánh khác');
  }

  return kho.id;
}

/**
 * Xác minh người dùng có quyền thao tác trên khoId mục tiêu hay không.
 */
export async function assertWarehouseOwnership(
  branchCode: string | null,
  khoId: string
): Promise<void> {
  if (!branchCode) {
    return;
  }

  const kho = await prisma.kho.findUnique({
    where: { id: khoId },
    select: { maKho: true },
  });

  if (!kho || kho.maKho !== branchCode) {
    throw createForbiddenError(
      `Bạn chỉ được phép xem và duyệt phiếu thuộc chi nhánh ${branchCode} (không thể thao tác trên ${kho?.maKho || 'kho khác'})`
    );
  }
}
