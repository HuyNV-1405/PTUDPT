import prisma from '../config/prisma';

function getSiteCodeTag(): string {
  const siteId = (process.env.SITE_ID || 'SITE_CENTRAL').toUpperCase();
  if (siteId === 'SITE_HN') return 'HN';
  if (siteId === 'SITE_HCM') return 'HCM';
  return 'CTR';
}

function getVnMonthSlug(): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Ho_Chi_Minh',
    year: 'numeric',
    month: '2-digit',
  })
    .format(new Date())
    .replace('-', '');
}

export async function generateReceiptCode(): Promise<string> {
  const dateStr = getVnMonthSlug();
  const count = await prisma.phieuNhapKho.count();
  const nextNumber = (count + 1).toString().padStart(3, '0');
  return `PN-${getSiteCodeTag()}-${dateStr}-${nextNumber}`;
}

export async function generateDispatchCode(): Promise<string> {
  const dateStr = getVnMonthSlug();
  const count = await prisma.phieuXuatKho.count();
  const nextNumber = (count + 1).toString().padStart(3, '0');
  return `PX-${getSiteCodeTag()}-${dateStr}-${nextNumber}`;
}

export async function generateTransferCode(): Promise<string> {
  const dateStr = getVnMonthSlug();
  const count = await prisma.phieuChuyenKho.count();
  const nextNumber = (count + 1).toString().padStart(3, '0');
  return `PC-${getSiteCodeTag()}-${dateStr}-${nextNumber}`;
}

export async function generateAuditCode(): Promise<string> {
  const dateStr = getVnMonthSlug();
  const count = await prisma.phieuKiemKe.count();
  const nextNumber = (count + 1).toString().padStart(3, '0');
  return `PKK-${getSiteCodeTag()}-${dateStr}-${nextNumber}`;
}

