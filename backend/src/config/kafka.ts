import { Kafka, Producer, logLevel } from 'kafkajs';
import { getCurrentTraceId } from '../middlewares/trace.middleware';

const kafkaBrokers = (process.env.KAFKA_BROKERS || 'kafka:9092').split(',');
const siteId = process.env.SITE_ID || 'SITE_CENTRAL';

const kafka = new Kafka({
  clientId: `wms-${siteId.toLowerCase()}`,
  brokers: kafkaBrokers,
  logLevel: logLevel.NOTHING,
  retry: {
    initialRetryTime: 300,
    retries: 3,
  },
});

let producer: Producer | null = null;
let isConnected = false;

export async function getKafkaProducer(): Promise<Producer | null> {
  if (isConnected && producer) return producer;

  try {
    producer = kafka.producer();
    await producer.connect();
    isConnected = true;
    console.log(`📡 [KAFKA] Đã kết nối thành công tới Kafka Broker: ${kafkaBrokers.join(', ')}`);
    return producer;
  } catch (err: any) {
    console.warn(`⚠️ [KAFKA] Chưa thể kết nối tới Kafka Broker (${err.message}). Bỏ qua để không chặn tiến trình.`);
    return null;
  }
}

export interface InventorySyncEventData {
  outboxId?: string;
  traceId?: string;
  eventType: 'STOCK_IN' | 'STOCK_OUT' | 'STOCK_ADJUST' | 'STOCK_TRANSFER' | 'PRODUCT_CREATED';
  khoId: string;
  hangHoaId: string;
  soLuong: number;
  viTriId?: string;
  maKho?: string;
  maHH?: string;
  maViTri?: string;
  soLuongTon?: number;
  soLuongTamGiu?: number;
  soLuongKhaDung?: number;
  product?: {
    maHH: string;
    tenHH: string;
    donViTinh: string;
    giaNhap: number;
    giaXuat: number;
    dinhMucToiThieu: number;
    dinhMucToiDa: number;
    maLoai?: string;
    tenLoai?: string;
    tenNCC?: string;
    moTa?: string | null;
  };
  maPhieu?: string;
  ghiChu?: string;
}

/**
 * Bắn sự kiện biến động tồn kho vào Kafka Topic: wms.inventory.events
 * Trả về true nếu gửi thành công, false nếu Kafka chưa sẵn sàng / lỗi.
 */
export async function emitInventoryEvent(data: InventorySyncEventData): Promise<boolean> {
  try {
    const prod = await getKafkaProducer();
    if (!prod) return false;

    const traceId = data.traceId || getCurrentTraceId();
    const payload = {
      sourceSite: siteId,
      timestamp: new Date().toISOString(),
      ...(traceId ? { traceId } : {}),
      ...data,
    };

    await prod.send({
      topic: 'wms.inventory.events',
      messages: [
        {
          key: data.maKho || data.khoId,
          value: JSON.stringify(payload),
          headers: {
            site: siteId,
            eventType: data.eventType,
            ...(data.outboxId ? { outboxId: data.outboxId } : {}),
            ...(traceId ? { 'x-trace-id': traceId } : {}),
          },
        },
      ],
    });

    console.log(`📨 [KAFKA-PRODUCER] Đã bắn sự kiện "${data.eventType}" lên topic "wms.inventory.events" (Site: ${siteId})`);
    return true;
  } catch (err: any) {
    isConnected = false;
    console.warn(`⚠️ [KAFKA-PRODUCER] Gửi sự kiện thất bại: ${err.message}`);
    return false;
  }
}

/**
 * Bắn sự kiện điều chuyển liên kho vào Kafka Topic: wms.transfer.events
 */
export async function emitTransferEvent(data: {
  transferCode: string;
  khoNguonId: string;
  khoDichId: string;
  status: string;
  phase: string;
  items: any[];
}) {
  try {
    const prod = await getKafkaProducer();
    if (!prod) return;

    const payload = {
      sourceSite: siteId,
      timestamp: new Date().toISOString(),
      ...data,
    };

    await prod.send({
      topic: 'wms.transfer.events',
      messages: [
        {
          key: data.transferCode,
          value: JSON.stringify(payload),
          headers: {
            site: siteId,
            phase: data.phase,
          },
        },
      ],
    });

    console.log(`📨 [KAFKA-PRODUCER] Đã bắn sự kiện chuyển kho "${data.transferCode}" (${data.phase}) lên topic "wms.transfer.events"`);
  } catch (err: any) {
    console.warn(`⚠️ [KAFKA-PRODUCER] Gửi sự kiện chuyển kho thất bại: ${err.message}`);
  }
}

export interface InvoiceEodEventData {
  outboxId?: string;
  traceId?: string;
  eventType: 'EOD_INVOICE_SUMMARY';
  ngayBaoCao: string;
  maKho: string;
  tenKho: string;
  nguonDongBo: string;
  summary: {
    soHoaDonNhap: number;
    tongTienNhap: number;
    soHoaDonXuat: number;
    tongTienXuat: number;
    chenhLechThuChi: number;
    tongSoHoaDon: number;
  };
  invoices: any[];
}

/**
 * Bắn sự kiện tổng hợp Hóa đơn cuối ngày vào Kafka Topic: wms.invoice.eod
 */
export async function emitInvoiceEodEvent(data: InvoiceEodEventData): Promise<boolean> {
  try {
    const prod = await getKafkaProducer();
    if (!prod) return false;

    const traceId = data.traceId || getCurrentTraceId();
    const payload = {
      sourceSite: siteId,
      timestamp: new Date().toISOString(),
      ...(traceId ? { traceId } : {}),
      ...data,
    };

    await prod.send({
      topic: 'wms.invoice.eod',
      messages: [
        {
          key: `${data.maKho}:${data.ngayBaoCao}`,
          value: JSON.stringify(payload),
          headers: {
            site: siteId,
            eventType: data.eventType,
            ...(data.outboxId ? { outboxId: data.outboxId } : {}),
            ...(traceId ? { 'x-trace-id': traceId } : {}),
          },
        },
      ],
    });

    console.log(
      `📨 [KAFKA-PRODUCER] Đã bắn sự kiện EOD Hóa đơn (${data.maKho} | ${data.ngayBaoCao} | ${data.summary.tongSoHoaDon} HĐ) lên topic "wms.invoice.eod"`
    );
    return true;
  } catch (err: any) {
    isConnected = false;
    console.warn(`⚠️ [KAFKA-PRODUCER] Gửi sự kiện EOD Hóa đơn thất bại: ${err.message}`);
    return false;
  }
}
