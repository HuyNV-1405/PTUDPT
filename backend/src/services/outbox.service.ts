import { OutboxStatus } from '@prisma/client';
import prisma from '../config/prisma';
import { emitInventoryEvent, emitTransferEvent, emitInvoiceEodEvent } from '../config/kafka';

const MAX_RETRIES = 5;
const BATCH_SIZE = 20;

export class OutboxService {
  private static timer: NodeJS.Timeout | null = null;
  private static isFlushing = false;

  static startWorker(intervalMs = 2000) {
    if (this.timer) return;
    this.timer = setInterval(() => {
      void this.flush();
    }, intervalMs);
    console.log(`📤 [OUTBOX-WORKER] Đã khởi chạy Outbox Worker (chu kỳ ${intervalMs}ms, maxRetries=${MAX_RETRIES})`);
  }

  static async flush(): Promise<{ processed: number; succeeded: number; failed: number }> {
    if (this.isFlushing) return { processed: 0, succeeded: 0, failed: 0 };
    this.isFlushing = true;

    let processed = 0;
    let succeeded = 0;
    let failed = 0;

    try {
      const pendingRows = await prisma.suKienDongBo.findMany({
        where: { trangThaiGui: OutboxStatus.PENDING },
        orderBy: { ngayTao: 'asc' },
        take: BATCH_SIZE,
      });

      if (pendingRows.length === 0) {
        return { processed: 0, succeeded: 0, failed: 0 };
      }

      for (const row of pendingRows) {
        // Claim optimistic lock: chuyển từ PENDING -> PROCESSING
        const claimed = await prisma.suKienDongBo.updateMany({
          where: { id: row.id, trangThaiGui: OutboxStatus.PENDING },
          data: { trangThaiGui: OutboxStatus.PROCESSING },
        });
        if (claimed.count === 0) continue;

        processed++;
        const payload = (row.payload || {}) as any;

        try {
          let sent = false;
          if (row.topic === 'wms.transfer.events') {
            await emitTransferEvent(payload);
            sent = true;
          } else if (row.topic === 'wms.invoice.eod') {
            sent = await emitInvoiceEodEvent({
              ...payload,
              outboxId: row.id,
            });
          } else {
            sent = await emitInventoryEvent({
              ...payload,
              outboxId: row.id,
            });
          }

          if (sent) {
            await prisma.suKienDongBo.update({
              where: { id: row.id },
              data: {
                trangThaiGui: OutboxStatus.COMPLETED,
                ngayGui: new Date(),
                loiCuoi: null,
              },
            });
            succeeded++;
          } else {
            throw new Error('Kafka producer không sẵn sàng');
          }
        } catch (err: any) {
          const nextRetries = row.soLanThu + 1;
          const isDead = nextRetries >= MAX_RETRIES;
          await prisma.suKienDongBo.update({
            where: { id: row.id },
            data: {
              trangThaiGui: isDead ? OutboxStatus.FAILED : OutboxStatus.PENDING,
              soLanThu: nextRetries,
              loiCuoi: err?.message || 'Lỗi gửi sự kiện Kafka',
            },
          });
          failed++;
          if (isDead) {
            console.error(`💀 [OUTBOX-DLQ] Sự kiện ${row.id} (${row.loaiSuKien}) vượt quá ${MAX_RETRIES} lần thử, chuyển vào DLQ.`);
          }
        }
      }
    } finally {
      this.isFlushing = false;
    }

    return { processed, succeeded, failed };
  }

  static async getStatus() {
    const [pending, processing, completed, dlq] = await Promise.all([
      prisma.suKienDongBo.count({ where: { trangThaiGui: OutboxStatus.PENDING } }),
      prisma.suKienDongBo.count({ where: { trangThaiGui: OutboxStatus.PROCESSING } }),
      prisma.suKienDongBo.count({ where: { trangThaiGui: OutboxStatus.COMPLETED } }),
      prisma.suKienDongBo.count({ where: { trangThaiGui: OutboxStatus.FAILED } }),
    ]);
    return { pending, processing, completed, dlq };
  }

  static async getDlqEvents(limit = 50) {
    return prisma.suKienDongBo.findMany({
      where: { trangThaiGui: OutboxStatus.FAILED },
      orderBy: { ngayTao: 'desc' },
      take: limit,
    });
  }

  static async retryDlq(id?: string): Promise<number> {
    const where: any = { trangThaiGui: OutboxStatus.FAILED };
    if (id) where.id = id;
    const res = await prisma.suKienDongBo.updateMany({
      where,
      data: {
        trangThaiGui: OutboxStatus.PENDING,
        soLanThu: 0,
        loiCuoi: null,
      },
    });
    void this.flush();
    return res.count;
  }
}
