import { describe, it, expect, vi, beforeEach } from 'vitest';
import { Role } from '@prisma/client';
import {
  getUserBranchCode,
  resolveScopedKhoId,
  assertWarehouseOwnership,
} from './branch-scope.util';
import prisma from '../config/prisma';

vi.mock('../config/prisma', () => ({
  default: {
    kho: { findUnique: vi.fn() },
  },
}));

const mockedPrisma = prisma as unknown as {
  kho: { findUnique: ReturnType<typeof vi.fn> };
};

describe('branch-scope.util', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('returns null (unrestricted) for ADMIN regardless of maChiNhanh', () => {
    expect(
      getUserBranchCode({ role: Role.ADMIN, maChiNhanh: 'CENTRAL', username: 'admin' })
    ).toBeNull();
    expect(
      getUserBranchCode({ role: Role.ADMIN, maChiNhanh: 'KHO-HN', username: 'admin_hn' })
    ).toBeNull();
  });

  it('returns explicit branch code for branch manager accounts', () => {
    expect(
      getUserBranchCode({ role: Role.QUAN_LY_KHO, maChiNhanh: 'KHO-HCM', username: 'kho_hcm' })
    ).toBe('KHO-HCM');
    expect(
      getUserBranchCode({ role: Role.QUAN_LY_KHO, maChiNhanh: 'KHO-HN', username: 'kho_hn' })
    ).toBe('KHO-HN');
  });

  it('infers branch code from username when maChiNhanh is missing on non-admin user', () => {
    expect(
      getUserBranchCode({ role: Role.QUAN_LY_KHO, maChiNhanh: null, username: 'kho_hcm' })
    ).toBe('KHO-HCM');
    expect(
      getUserBranchCode({ role: Role.QUAN_LY_KHO, maChiNhanh: 'CENTRAL', username: 'kho_hn' })
    ).toBe('KHO-HN');
  });

  it('resolveScopedKhoId allows ADMIN to query any khoId and scopes branch users to their own khoId', async () => {
    expect(await resolveScopedKhoId(null, 'any-kho-id')).toBe('any-kho-id');

    mockedPrisma.kho.findUnique.mockResolvedValue({ id: 'hcm-id', maKho: 'KHO-HCM' });
    expect(await resolveScopedKhoId('KHO-HCM')).toBe('hcm-id');
    await expect(resolveScopedKhoId('KHO-HCM', 'hn-id')).rejects.toThrow(
      'Bạn không có quyền truy cập dữ liệu của chi nhánh khác'
    );
  });

  it('assertWarehouseOwnership allows matching branch and blocks cross-branch approval', async () => {
    await expect(assertWarehouseOwnership(null, 'hn-id')).resolves.toBeUndefined();

    mockedPrisma.kho.findUnique.mockResolvedValueOnce({ maKho: 'KHO-HCM' });
    await expect(assertWarehouseOwnership('KHO-HCM', 'hcm-id')).resolves.toBeUndefined();

    mockedPrisma.kho.findUnique.mockResolvedValueOnce({ maKho: 'KHO-HN' });
    await expect(assertWarehouseOwnership('KHO-HCM', 'hn-id')).rejects.toThrow(
      'Bạn chỉ được phép xem và duyệt phiếu thuộc chi nhánh KHO-HCM'
    );
  });
});
