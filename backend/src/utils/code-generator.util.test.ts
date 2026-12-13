import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  generateReceiptCode,
  generateDispatchCode,
  generateTransferCode,
  generateAuditCode,
} from './code-generator.util';
import prisma from '../config/prisma';

vi.mock('../config/prisma', () => ({
  default: {
    phieuNhapKho: { count: vi.fn() },
    phieuXuatKho: { count: vi.fn() },
    phieuChuyenKho: { count: vi.fn() },
    phieuKiemKe: { count: vi.fn() },
  },
}));

const mockedPrisma = prisma as unknown as {
  phieuNhapKho: { count: ReturnType<typeof vi.fn> };
  phieuXuatKho: { count: ReturnType<typeof vi.fn> };
  phieuChuyenKho: { count: ReturnType<typeof vi.fn> };
  phieuKiemKe: { count: ReturnType<typeof vi.fn> };
};

describe('code-generator.util', () => {
  const originalSiteId = process.env.SITE_ID;

  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-13T08:00:00.000Z'));
    delete process.env.SITE_ID;
  });

  afterEach(() => {
    vi.useRealTimers();
    if (originalSiteId === undefined) {
      delete process.env.SITE_ID;
    } else {
      process.env.SITE_ID = originalSiteId;
    }
  });

  it('generates receipt code with default CTR site tag and 3-digit zero padding', async () => {
    mockedPrisma.phieuNhapKho.count.mockResolvedValueOnce(0);

    const code = await generateReceiptCode();

    expect(code).toBe('PN-CTR-202612-001');
    expect(mockedPrisma.phieuNhapKho.count).toHaveBeenCalledTimes(1);
  });

  it('generates dispatch code for SITE_HN (case-insensitive) and increments count', async () => {
    process.env.SITE_ID = 'site_hn';
    mockedPrisma.phieuXuatKho.count.mockResolvedValueOnce(8);

    const code = await generateDispatchCode();

    expect(code).toBe('PX-HN-202612-009');
    expect(mockedPrisma.phieuXuatKho.count).toHaveBeenCalledTimes(1);
  });

  it('generates transfer code for SITE_HCM and preserves counts over 999 without truncation', async () => {
    process.env.SITE_ID = 'SITE_HCM';
    mockedPrisma.phieuChuyenKho.count.mockResolvedValueOnce(1045);

    const code = await generateTransferCode();

    expect(code).toBe('PC-HCM-202612-1046');
  });

  it('generates audit code and falls back to CTR for unknown SITE_ID values', async () => {
    process.env.SITE_ID = 'SITE_OTHER';
    mockedPrisma.phieuKiemKe.count.mockResolvedValueOnce(3);

    const code = await generateAuditCode();

    expect(code).toBe('PKK-CTR-202612-004');
  });

  it('formats YYYYMM according to Asia/Ho_Chi_Minh timezone across UTC month boundaries', async () => {
    process.env.SITE_ID = 'SITE_HN';
    // 2026-12-31 18:30 UTC is 2027-01-01 01:30 in Asia/Ho_Chi_Minh (UTC+7)
    vi.setSystemTime(new Date('2026-12-31T18:30:00.000Z'));
    mockedPrisma.phieuNhapKho.count.mockResolvedValueOnce(4);

    const code = await generateReceiptCode();

    expect(code).toBe('PN-HN-202701-005');
  });

  it('propagates database errors when counting existing documents fails', async () => {
    mockedPrisma.phieuNhapKho.count.mockRejectedValueOnce(new Error('DB connection failed'));

    await expect(generateReceiptCode()).rejects.toThrow('DB connection failed');
  });
});
