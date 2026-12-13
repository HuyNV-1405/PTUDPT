const express = require('express');
const axios = require('axios');
const { Kafka, logLevel } = require('kafkajs');

const app = express();
app.use(express.json());

const PORT = process.env.PORT || 5055;
const KAFKA_BROKERS = (process.env.KAFKA_BROKERS || 'kafka:9092').split(',');
const SYNC_INTERVAL_SEC = parseInt(process.env.SYNC_INTERVAL_SEC || '30', 10);
const CENTRAL_LB_URL = process.env.CENTRAL_LB_URL || 'http://lb_central';
const HN_LB_URL = process.env.HN_LB_URL || 'http://lb_hn';
const HCM_LB_URL = process.env.HCM_LB_URL || 'http://lb_hcm';
const SYNC_SECRET = process.env.SYNC_SECRET || 'wms-internal-sync-2026';

let syncHistory = [];
let recentKafkaEvents = [];
let dlqEvents = [];
const processedOutboxIds = new Set();
let isSyncing = false;

function markOutboxProcessed(outboxId) {
  if (!outboxId) return true;
  if (processedOutboxIds.has(outboxId)) return false;
  processedOutboxIds.add(outboxId);
  if (processedOutboxIds.size > 1000) {
    const first = processedOutboxIds.values().next().value;
    processedOutboxIds.delete(first);
  }
  return true;
}

async function forwardEventToTarget(targetName, url, path, payload, outboxId) {
  const headers = {
    'x-sync-secret': SYNC_SECRET,
    ...(payload?.traceId ? { 'x-trace-id': payload.traceId } : {}),
  };
  try {
    await axios.post(`${url}${path}`, payload, { headers, timeout: 4000 });
    return true;
  } catch (err) {
    console.warn(`   ❌ [REALTIME-SYNC] Lỗi đồng bộ sang ${targetName}: ${err.message} -> Đẩy vào DLQ`);
    dlqEvents.unshift({
      id: `DLQ-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
      outboxId: outboxId || null,
      targetName,
      url: `${url}${path}`,
      payload,
      error: err.message,
      retries: 0,
      failedAt: new Date().toISOString(),
    });
    if (dlqEvents.length > 100) dlqEvents.pop();
    return false;
  }
}

// =========================================================================
// KAFKA CLIENT & CONSUMER SETUP
// =========================================================================
const kafka = new Kafka({
  clientId: 'wms-sync-service-coordinator',
  brokers: KAFKA_BROKERS,
  logLevel: logLevel.NOTHING,
  retry: {
    initialRetryTime: 500,
    retries: 5,
  },
});

let kafkaProducer = null;

async function initKafka() {
  console.log(`\n=============================================================`);
  console.log(`🔌 [KAFKA] Đang khởi tạo kết nối tới Kafka Broker: ${KAFKA_BROKERS.join(', ')}...`);
  console.log(`=============================================================`);

  try {
    // 0. Đảm bảo tất cả Topics tồn tại sẵn trên Kafka trước khi subscribe (tránh lỗi This server does not host this topic-partition)
    const admin = kafka.admin();
    await admin.connect();
    await admin.createTopics({
      waitForLeaders: true,
      topics: [
        { topic: 'wms.inventory.events', numPartitions: 1, replicationFactor: 1 },
        { topic: 'wms.transfer.events', numPartitions: 1, replicationFactor: 1 },
        { topic: 'wms.sync.periodic', numPartitions: 1, replicationFactor: 1 },
        { topic: 'wms.invoice.eod', numPartitions: 1, replicationFactor: 1 },
      ],
    });
    await admin.disconnect();

    // 1. Khởi tạo Producer
    kafkaProducer = kafka.producer();
    await kafkaProducer.connect();
    console.log(`✅ [KAFKA-PRODUCER] Sẵn sàng gửi tin nhắn.`);

    // 2. Khởi tạo Consumer sự kiện tồn kho / định kỳ
    const consumer = kafka.consumer({ groupId: 'wms-central-sync-group' });
    await consumer.connect();
    await consumer.subscribe({
      topics: ['wms.inventory.events', 'wms.transfer.events', 'wms.sync.periodic'],
      fromBeginning: false,
    });

    // 2b. Consumer riêng cho Hóa đơn cuối ngày (fromBeginning: true cho lần đầu để không sót bản tin gửi lúc service khởi động)
    const eodConsumer = kafka.consumer({ groupId: 'wms-central-eod-group' });
    await eodConsumer.connect();
    await eodConsumer.subscribe({
      topic: 'wms.invoice.eod',
      fromBeginning: true,
    });
    await eodConsumer.run({
      eachMessage: async ({ topic, partition, message }) => {
        try {
          const valueStr = message.value ? message.value.toString() : '{}';
          const payload = JSON.parse(valueStr);
          recentKafkaEvents.unshift({
            id: `EVT-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
            topic,
            partition,
            offset: message.offset,
            key: message.key ? message.key.toString() : null,
            payload,
            receivedAt: new Date().toISOString(),
          });
          if (recentKafkaEvents.length > 50) recentKafkaEvents.pop();

          if (!markOutboxProcessed(payload.outboxId)) {
            console.log(`   ⏭️ [IDEMPOTENCY] Bỏ qua EOD outboxId=${payload.outboxId} đã xử lý trước đó.`);
            return;
          }
          const ok = await forwardEventToTarget(
            'SITE_CENTRAL',
            CENTRAL_LB_URL,
            '/api/sync/eod-invoices',
            payload,
            payload.outboxId
          );
          if (ok) {
            console.log(
              `   🧾 [KAFKA-EOD] Đã đồng bộ tổng hợp Hóa đơn cuối ngày (${payload.maKho} | ${payload.ngayBaoCao} | ${payload.summary?.tongSoHoaDon || 0} HĐ) về SITE_CENTRAL`
            );
          }
        } catch (e) {
          console.warn(`   ⚠️ Lỗi xử lý thông điệp Kafka EOD:`, e.message);
        }
      },
    });

    await consumer.run({
      eachMessage: async ({ topic, partition, message }) => {
        try {
          const valueStr = message.value ? message.value.toString() : '{}';
          const payload = JSON.parse(valueStr);
          const eventItem = {
            id: `EVT-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
            topic,
            partition,
            offset: message.offset,
            key: message.key ? message.key.toString() : null,
            payload,
            receivedAt: new Date().toISOString(),
          };

          recentKafkaEvents.unshift(eventItem);
          if (recentKafkaEvents.length > 50) recentKafkaEvents.pop();

          console.log(`\n📥 [KAFKA-CONSUMER] NHẬN SỰ KIỆN TỪ TOPIC [${topic}]:`);
          console.log(`   Offset: ${message.offset} | Nguồn: ${payload.sourceSite || 'Unknown'}`);
          console.log(`   Dữ liệu: ${JSON.stringify(payload)}`);

          // Thực thi đồng bộ dữ liệu thực tế theo sự kiện Kafka (có chống xử lý trùng Idempotency + DLQ)
          if (topic === 'wms.inventory.events') {
            if (!markOutboxProcessed(payload.outboxId)) {
              console.log(`   ⏭️ [IDEMPOTENCY] Bỏ qua outboxId=${payload.outboxId} đã xử lý trước đó.`);
              return;
            }
            if (payload.eventType === 'PRODUCT_CREATED' && payload.product) {
              const targets = [];
              if (payload.sourceSite !== 'SITE_CENTRAL') targets.push({ name: 'SITE_CENTRAL', url: CENTRAL_LB_URL });
              if (payload.sourceSite !== 'SITE_HN') targets.push({ name: 'SITE_HN', url: HN_LB_URL });
              if (payload.sourceSite !== 'SITE_HCM') targets.push({ name: 'SITE_HCM', url: HCM_LB_URL });

              for (const t of targets) {
                await forwardEventToTarget(t.name, t.url, '/api/sync/sync-product', { product: payload.product }, payload.outboxId);
              }
              console.log(`   ⚡ [REALTIME-SYNC] Đã đồng bộ sản phẩm mới ${payload.maHH} sang ${targets.length} Site.`);
            } else if (payload.maKho && payload.maHH && payload.maViTri) {
              const targetUrls = [];
              if (payload.sourceSite === 'SITE_HN' || payload.sourceSite === 'SITE_HCM') {
                targetUrls.push({ name: 'SITE_CENTRAL', url: CENTRAL_LB_URL });
              } else if (payload.sourceSite === 'SITE_CENTRAL') {
                if (payload.maKho === 'KHO-HN') {
                  targetUrls.push({ name: 'SITE_HN', url: HN_LB_URL });
                } else if (payload.maKho === 'KHO-HCM') {
                  targetUrls.push({ name: 'SITE_HCM', url: HCM_LB_URL });
                }
              }

              for (const t of targetUrls) {
                const ok = await forwardEventToTarget(t.name, t.url, '/api/sync/apply-stock', payload, payload.outboxId);
                if (ok) {
                  console.log(
                    `   ⚡ [REALTIME-SYNC] Đã đồng bộ ${payload.maHH} (${payload.maKho} / ${payload.maViTri} = ${payload.soLuongTon}) sang ${t.name}`
                  );
                }
              }
            }
          }
        } catch (e) {
          console.warn(`   ⚠️ Lỗi phân tích thông điệp Kafka:`, e.message);
        }
      },
    });

    console.log(`✅ [KAFKA-CONSUMER] Đã subscribe các topic: wms.inventory.events, wms.transfer.events, wms.sync.periodic, wms.invoice.eod`);
  } catch (err) {
    console.warn(`⚠️ [KAFKA] Chưa thể kết nối Kafka lúc này (${err.message}). Sẽ thử lại khi Kafka khởi động xong.`);
    setTimeout(initKafka, 5000);
  }
}

// Bắt đầu kết nối Kafka sau 3 giây để chờ Kafka broker sẵn sàng
setTimeout(initKafka, 3000);

// =========================================================================
// ĐỒNG BỘ ĐỊNH KỲ QUA KAFKA & API (PERIODIC SYNC)
// =========================================================================
async function runCrossSiteSync(triggeredBy = 'SCHEDULED_TIMER') {
  if (isSyncing) return { status: 'ALREADY_RUNNING' };
  isSyncing = true;
  const startTime = Date.now();
  const syncEvent = {
    id: `SYNC-${Date.now()}`,
    triggeredBy,
    timestamp: new Date().toISOString(),
    sites: {
      siteHN: { status: 'PENDING', itemsSynced: 0 },
      siteHCM: { status: 'PENDING', itemsSynced: 0 },
    },
    status: 'IN_PROGRESS',
  };

  console.log(`\n🔄 [SYNC-WORKER] Bắt đầu chu kỳ đồng bộ dữ liệu liên Site [${syncEvent.id}] - Kích hoạt bởi: ${triggeredBy}`);

  try {
    const headers = { 'x-sync-secret': SYNC_SECRET };
    let centralSnap = null;
    let hnSnap = null;
    let hcmSnap = null;

    // 1. Lấy snapshot thật từ Site 2 (Kho Hà Nội)
    try {
      const hnRes = await axios.get(`${HN_LB_URL}/api/sync/snapshot`, { headers, timeout: 4000 });
      hnSnap = hnRes.data;
      syncEvent.sites.siteHN.status = 'SUCCESS';
      syncEvent.sites.siteHN.itemsSynced = hnSnap.records?.length || 0;
      syncEvent.sites.siteHN.pendingOutbox = hnSnap.pendingOutbox || 0;
      console.log(`   ✅ Site 2 (HN): ${syncEvent.sites.siteHN.itemsSynced} bản ghi, outbox pending=${syncEvent.sites.siteHN.pendingOutbox}`);
    } catch (err) {
      syncEvent.sites.siteHN.status = 'FAILED';
      syncEvent.sites.siteHN.error = err.message;
      console.log(`   ⚠️ Site 2 không phản hồi (${err.message})`);
    }

    // 2. Lấy snapshot thật từ Site 3 (Kho TP.HCM)
    try {
      const hcmRes = await axios.get(`${HCM_LB_URL}/api/sync/snapshot`, { headers, timeout: 4000 });
      hcmSnap = hcmRes.data;
      syncEvent.sites.siteHCM.status = 'SUCCESS';
      syncEvent.sites.siteHCM.itemsSynced = hcmSnap.records?.length || 0;
      syncEvent.sites.siteHCM.pendingOutbox = hcmSnap.pendingOutbox || 0;
      console.log(`   ✅ Site 3 (HCM): ${syncEvent.sites.siteHCM.itemsSynced} bản ghi, outbox pending=${syncEvent.sites.siteHCM.pendingOutbox}`);
    } catch (err) {
      syncEvent.sites.siteHCM.status = 'FAILED';
      syncEvent.sites.siteHCM.error = err.message;
      console.log(`   ⚠️ Site 3 không phản hồi (${err.message})`);
    }

    // 3. Lấy snapshot thật từ Site 1 (Trung tâm) & đối soát các bản ghi lệch (nếu Outbox đang rảnh)
    let reconciledCount = 0;
    try {
      const centralRes = await axios.get(`${CENTRAL_LB_URL}/api/sync/snapshot`, { headers, timeout: 4000 });
      centralSnap = centralRes.data;
      const totalPendingOutbox =
        (centralSnap.pendingOutbox || 0) +
        (hnSnap?.pendingOutbox || 0) +
        (hcmSnap?.pendingOutbox || 0);

      if (totalPendingOutbox === 0) {
        const centralMap = new Map(
          (centralSnap.records || []).map((r) => [`${r.maKho}|${r.maHH}|${r.maViTri}`, r])
        );

        const branchRecords = [...(hnSnap?.records || []), ...(hcmSnap?.records || [])];
        for (const rec of branchRecords) {
          const key = `${rec.maKho}|${rec.maHH}|${rec.maViTri}`;
          const c = centralMap.get(key);
          if (
            !c ||
            c.soLuongTon !== rec.soLuongTon ||
            c.soLuongTamGiu !== rec.soLuongTamGiu ||
            c.soLuongKhaDung !== rec.soLuongKhaDung
          ) {
            await axios.post(`${CENTRAL_LB_URL}/api/sync/apply-stock`, rec, { headers, timeout: 4000 });
            reconciledCount++;
          }
        }
      }
      syncEvent.reconciledCount = reconciledCount;
      console.log(`   🏢 [RECONCILE] Đối soát xong với Site 1 (Đã vá ${reconciledCount} bản ghi lệch).`);
    } catch (err) {
      console.log(`   ⚠️ Cảnh báo đối soát Site 1: ${err.message}`);
    }

    // 4. Tự động retry DLQ nếu có sự kiện lỗi trước đó
    if (dlqEvents.length > 0) {
      const remaining = [];
      for (const item of dlqEvents) {
        try {
          await axios.post(item.url, item.payload, { headers, timeout: 4000 });
          console.log(`   🔁 [DLQ-RETRY] Đã gửi lại thành công ${item.id} tới ${item.targetName}`);
        } catch (retryErr) {
          item.retries += 1;
          item.error = retryErr.message;
          if (item.retries < 5) remaining.push(item);
        }
      }
      dlqEvents = remaining;
    }

    // 5. Bắn bản tin tổng hợp định kỳ vào Topic wms.sync.periodic
    if (kafkaProducer) {
      try {
        await kafkaProducer.send({
          topic: 'wms.sync.periodic',
          messages: [
            {
              key: syncEvent.id,
              value: JSON.stringify({
                syncId: syncEvent.id,
                triggeredBy,
                timestamp: syncEvent.timestamp,
                hnStockCount: syncEvent.sites.siteHN.itemsSynced,
                hcmStockCount: syncEvent.sites.siteHCM.itemsSynced,
                reconciledCount,
                dlqRemaining: dlqEvents.length,
              }),
            },
          ],
        });
      } catch (kErr) {
        console.warn(`   ⚠️ Lỗi gửi bản tin Kafka:`, kErr.message);
      }
    }

    syncEvent.durationMs = Date.now() - startTime;
    syncEvent.status = 'COMPLETED';
    console.log(`🏁 [SYNC-WORKER] Hoàn tất đồng bộ [${syncEvent.id}] trong ${syncEvent.durationMs}ms\n`);
  } catch (error) {
    syncEvent.status = 'ERROR';
    syncEvent.error = error.message;
  } finally {
    isSyncing = false;
    syncHistory.unshift(syncEvent);
    if (syncHistory.length > 20) syncHistory.pop();
  }

  return syncEvent;
}

// Lập lịch định kỳ
setInterval(() => {
  runCrossSiteSync('KAFKA_SCHEDULED_TIMER');
}, SYNC_INTERVAL_SEC * 1000);

// =========================================================================
// CHỐT SỔ & ĐỒNG BỘ HÓA ĐƠN CUỐI NGÀY (EOD KAFKA ORCHESTRATOR - 00:00 VN)
// =========================================================================
let lastAutoEodNewDay = null;

function getVnClockParts() {
  const now = new Date();
  const dateStr = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Ho_Chi_Minh',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
  const [y, m, d] = dateStr.split('-').map(Number);
  const yesterdayStr = new Date(Date.UTC(y, m - 1, d - 1)).toISOString().slice(0, 10);
  const timeParts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Ho_Chi_Minh',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  })
    .format(now)
    .split(':');
  return {
    dateStr,
    yesterdayStr,
    hour: parseInt(timeParts[0], 10) % 24,
    minute: parseInt(timeParts[1], 10),
  };
}

async function triggerEodInvoicesSync(ngayBaoCao, nguonDongBo = 'AUTO_EOD', options = {}) {
  const { catchUpOnly = false, autoCatchUp = false } = options;
  const targetDate = ngayBaoCao || getVnClockParts().dateStr;
  const headers = { 'x-sync-secret': SYNC_SECRET };
  console.log(`\n🧾 [EOD-ORCHESTRATOR] Bắt đầu chốt & đẩy Kafka Hóa đơn ngày ${targetDate} (${nguonDongBo}, catchUpOnly=${catchUpOnly})...`);

  const body = { ngayBaoCao: targetDate, nguonDongBo, catchUpOnly, autoCatchUp };
  const [hnResult, hcmResult] = await Promise.allSettled([
    axios.post(`${HN_LB_URL}/api/sync/trigger-eod`, body, { headers, timeout: 8000 }),
    axios.post(`${HCM_LB_URL}/api/sync/trigger-eod`, body, { headers, timeout: 8000 }),
  ]);

  // Chờ ngắn để Kafka Consumer đẩy bản tin về Site Chính xong trước khi trả kết quả UI
  await new Promise((resolve) => setTimeout(resolve, 1200));

  return {
    ngayBaoCao: targetDate,
    nguonDongBo,
    hn: hnResult.status === 'fulfilled' ? hnResult.value.data?.data : { error: hnResult.reason?.message },
    hcm: hcmResult.status === 'fulfilled' ? hcmResult.value.data?.data : { error: hcmResult.reason?.message },
  };
}

// Tự động chốt & đẩy dữ liệu của ngày vừa kết thúc vào lúc 00:00 (giờ Việt Nam Asia/Ho_Chi_Minh)
setInterval(() => {
  const { dateStr, yesterdayStr, hour, minute } = getVnClockParts();
  if (hour === 0 && minute < 5 && lastAutoEodNewDay !== dateStr) {
    lastAutoEodNewDay = dateStr;
    console.log(`🕛 [AUTO-EOD 00:00 VN] Sang ngày mới ${dateStr} -> Tự động chốt & đẩy Hóa đơn ngày ${yesterdayStr} từ các Site con lên Site Chính!`);
    void triggerEodInvoicesSync(yesterdayStr, 'AUTO_EOD', { autoCatchUp: true });
  }
}, 30 * 1000);

// Khi khởi động lại cụm dịch vụ, tự động đẩy bù các ngày quá khứ chưa đồng bộ (nếu máy tắt qua 00:00)
setTimeout(() => {
  const { yesterdayStr } = getVnClockParts();
  void triggerEodInvoicesSync(yesterdayStr, 'AUTO_EOD', { catchUpOnly: true });
}, 10 * 1000);

// =========================================================================
// API ENDPOINTS
// =========================================================================
app.get('/health', (req, res) => {
  res.json({
    status: 'UP',
    service: 'wms-sync-service',
    engine: 'Apache Kafka + Event-Driven CDC',
    intervalSec: SYNC_INTERVAL_SEC,
    kafkaBrokers: KAFKA_BROKERS,
  });
});

app.get('/sync/status', (req, res) => {
  res.json({
    broker: KAFKA_BROKERS,
    syncEngine: 'Apache Kafka (Topics: wms.inventory.events, wms.transfer.events, wms.sync.periodic, wms.invoice.eod)',
    autoEodSchedule: '00:00 Asia/Ho_Chi_Minh (auto-push yesterday + past unsynced days)',
    latestSync: syncHistory[0] || null,
    totalSyncs: syncHistory.length,
    recentKafkaEventsCount: recentKafkaEvents.length,
    history: syncHistory.slice(0, 5),
  });
});

// Endpoint xem trực tiếp các sự kiện Kafka đã nhận theo thời gian thực
app.get('/kafka/events', (req, res) => {
  res.json({
    success: true,
    total: recentKafkaEvents.length,
    dlqCount: dlqEvents.length,
    events: recentKafkaEvents,
  });
});

app.get('/kafka/dlq', (req, res) => {
  res.json({
    success: true,
    total: dlqEvents.length,
    events: dlqEvents,
  });
});

app.post('/sync/run-now', async (req, res) => {
  const result = await runCrossSiteSync('USER_MANUAL_TRIGGER');
  res.json({ success: true, result });
});

app.post('/sync/eod-now', async (req, res) => {
  try {
    const { ngayBaoCao, nguonDongBo } = req.body || {};
    const result = await triggerEodInvoicesSync(ngayBaoCao, nguonDongBo || 'MANUAL_SYNC');
    res.json({ success: true, result });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

app.get('/metrics', (req, res) => {
  res.json({
    service: 'wms-sync-service',
    uptimeSec: Math.round(process.uptime()),
    memoryMB: {
      rss: Math.round(process.memoryUsage().rss / 1024 / 1024),
      heapUsed: Math.round(process.memoryUsage().heapUsed / 1024 / 1024),
    },
    syncsRecorded: syncHistory.length,
    latestSync: syncHistory[0] || null,
    recentKafkaEvents: recentKafkaEvents.length,
    dlqPending: dlqEvents.length,
    processedOutboxCacheSize: processedOutboxIds.size,
  });
});

app.listen(PORT, () => {
  console.log(`🚀 WMS Cross-Site Sync Service đang chạy tại cổng ${PORT}`);
  console.log(`📬 Message Broker: Apache Kafka (KRaft mode)`);
  console.log(`⏰ Chu kỳ đồng bộ định kỳ: mỗi ${SYNC_INTERVAL_SEC} giây`);
  setTimeout(() => runCrossSiteSync('INITIAL_STARTUP'), 5000);
});
