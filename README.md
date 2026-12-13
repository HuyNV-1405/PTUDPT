# HỆ THỐNG QUẢN LÝ KHO PHÂN TÁN (DISTRIBUTED WAREHOUSE MANAGEMENT SYSTEM - WMS)

> **Đề tài:** Hệ thống Quản lý Kho hàng Phân tán 3 Site (Trụ sở chính – Kho Miền Bắc HN – Kho Miền Nam HCM)  
> **Công nghệ:** Node.js 20 (TypeScript, Express) • React 18 (Vite, TypeScript, Tailwind CSS) • PostgreSQL 16 (Streaming Replication) • Prisma ORM • Apache Kafka (KRaft) • Nginx Load Balancer • Docker Compose

---

## 1. TỔNG QUAN KIẾN TRÚC PHÂN TÁN

Hệ thống được triển khai dưới dạng cụm **17 Docker container** mô phỏng kiến trúc phân tán 3 Site độc lập:

| Site | Vai trò | Load Balancer | App Nodes (HA) | PostgreSQL Primary / Replica | Phân mảnh dữ liệu |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Site 1: Trụ sở chính (`SITE_CENTRAL`)** | Master Data, Điều phối SAGA, Tổng hợp Báo cáo & Hóa đơn EOD | `lb_central` (`:8000`) | `central_app_1` (`:5001`)<br>`central_app_2` (`:5002`) | `db_central_primary` (`:5431`)<br>`db_central_replica` (`:6431`) | Tổng hợp toàn quốc (`wms_central_db`) |
| **Site 2: Kho Miền Bắc (`SITE_HN`)** | Vận hành kho HN tự chủ (Nhập/Xuất/Vị trí/Hóa đơn) | `lb_hn` (`:8001`) | `hn_app_1` (`:5003`)<br>`hn_app_2` (`:5004`) | `db_hn_primary` (`:5432`)<br>`db_hn_replica` (`:6432`) | Phân mảnh `TON_KHO_HN` (`wms_hn_db`) |
| **Site 3: Kho Miền Nam (`SITE_HCM`)** | Vận hành kho HCM tự chủ (Nhập/Xuất/Vị trí/Hóa đơn) | `lb_hcm` (`:8002`) | `hcm_app_1` (`:5005`)<br>`hcm_app_2` (`:5006`) | `db_hcm_primary` (`:5434`)<br>`db_hcm_replica` (`:6433`) | Phân mảnh `TON_KHO_HCM` (`wms_hcm_db`) |

Hạ tầng đồng bộ & điều phối dùng chung:
- **`wms_kafka` (`:9092`):** Apache Kafka chạy ở chế độ KRaft (không cần Zookeeper), gồm 4 topic:
  - `wms.inventory.events`: Biến động tồn kho (`STOCK_IN`, `STOCK_OUT`, `STOCK_ADJUST`, `STOCK_TRANSFER`, `PRODUCT_CREATED`).
  - `wms.transfer.events`: Theo dõi trạng thái SAGA chuyển kho liên Site.
  - `wms.sync.periodic`: Nhịp đối soát snapshot định kỳ mỗi 30 giây.
  - `wms.invoice.eod`: Đồng bộ tổng hợp Hóa đơn cuối ngày (End-of-Day) từ HN & HCM về Site Chính.
- **`wms_sync_service` (`:5055`):** Kafka Consumer/Coordinator xử lý đồng bộ thời gian thực, đối soát snapshot 30s (`reconciliation`), hàng đợi lỗi **DLQ** tự retry, và lập lịch tự động chốt sổ Hóa đơn sang ngày mới lúc `00:00` (giờ `Asia/Ho_Chi_Minh`).

---

## 2. CẤU TRÚC THƯ MỤC DỰ ÁN

```text
udpt_N9-main/
├── docker-compose.distributed.yml   # Cấu hình cụm phân tán 17 containers (3 Sites + Kafka + Sync)
├── docker-compose.yml               # Cấu hình chạy nhanh 1 DB PostgreSQL cục bộ (dev đơn lẻ)
├── start-distributed.ps1            # Script khởi động & seed toàn bộ cụm phân tán trên Windows
├── stop-distributed.ps1             # Script dừng cụm container phân tán
├── README.md                        # Tài liệu hướng dẫn chính (file này)
├── HUONG_DAN_HE_THONG_PHAN_TAN.md   # Tài liệu chi tiết kiến trúc phân tán & kịch bản demo
├── Thiet_Ke_CSDL_Quan_Ly_Kho_Phan_Tan.pdf
├── .env.example                     # Mẫu biến môi trường tham khảo
├── .gitignore
│
├── backend/                         # Backend RESTful API (Node.js + TypeScript + Express + Prisma)
│   ├── Dockerfile
│   ├── package.json
│   ├── tsconfig.json
│   ├── prisma/
│   │   ├── schema.prisma            # Thiết kế CSDL (User, Kho, TonKho, HoaDon, BaoCaoHoaDonNgay, SuKienDongBo...)
│   │   ├── seed.ts                  # Seed mẫu cho môi trường đơn node
│   │   └── seed-distributed.ts      # Script seed phân mảnh cũ (tham khảo)
│   └── src/
│       ├── config/                  # prisma.ts, kafka.ts
│       ├── controllers/             # Auth, Product, Receipt, Dispatch, Transfer, Invoice, Inventory, Location, Notification
│       ├── middlewares/             # JWT auth + RBAC (ADMIN, QUAN_LY_KHO), Trace ID (x-trace-id), Error handler
│       ├── routes/                  # /api/*, /api/sync/*, /api/system/*, /api/invoices/*
│       ├── services/                # Receipt, Dispatch, Invoice, Saga, Outbox, Inventory, Product...
│       └── utils/                   # Code generator gắn thẻ site (CTR/HN/HCM), sync/alert helpers
│
├── distributed/                     # Thành phần triển khai phân tán
│   ├── nginx/                       # Cấu hình Round-Robin Load Balancer cho 3 Site
│   ├── scripts/
│   │   ├── init-replication.sh      # Khởi tạo user/slot Streaming Replication trên PostgreSQL Primary
│   │   └── seed-distributed.ts      # Script seed chuẩn cho 3 DB phân tán (CENTRAL, HN, HCM)
│   └── sync-service/                # Dịch vụ Kafka Consumer + EOD Scheduler + Reconciliation + DLQ
│
└── frontend/                        # Frontend React 18 + TypeScript + Vite + Tailwind CSS
    ├── package.json
    ├── vite.config.ts
    └── src/
        ├── api/client.ts            # Định tuyến Site thông minh (Port / URL ?site= / LocalStorage)
        ├── components/              # Dashboard, Products, Receipts, Dispatches, Invoices, Transfers, Inventory, Alerts, Audits, Users
        ├── types/                   # Kiểu dữ liệu TypeScript đồng bộ Backend
        └── App.tsx
```

---

## 3. YÊU CẦU MÔI TRƯỜNG

- **Docker Desktop** (đang bật và hỗ trợ `docker compose` v2)
- **Node.js `>= 20.x`** và **npm**
- **Git** (nếu clone mã nguồn từ GitHub)

---

## 4. HƯỚNG DẪN CÀI ĐẶT & KHỞI CHẠY SAU KHI CLONE TỪ GITHUB

### Cách 1: Chạy tự động trên Windows (Khuyên dùng)

Mở PowerShell tại thư mục gốc chứa `docker-compose.distributed.yml`:

```powershell
# 1. Cài dependencies Frontend (chỉ cần chạy lần đầu)
npm --prefix .\frontend install

# 2. Build 17 Docker containers, push schema Prisma & nạp dữ liệu mẫu cho cả 3 Site
.\start-distributed.ps1

# 3. Khởi chạy giao diện Web Client (Port 5173)
cd frontend
npm run dev
```

Mở trình duyệt tại **`http://localhost:5173`**.

---

### Cách 2: Chạy thủ công từng bước (Windows / Linux / macOS)

```bash
# Bước 1: Cài dependencies cho backend và frontend
npm --prefix backend install
npm --prefix frontend install

# Bước 2: Build và khởi chạy cụm 17 containers phân tán
docker compose -f docker-compose.distributed.yml up -d --build

# Đợi DB khởi động xong (~10 giây), sau đó restart 3 Nginx LB để đảm bảo nhận đúng IP container mới
docker restart lb_central lb_hn lb_hcm

# Bước 3: Generate Prisma Client, đẩy schema & seed dữ liệu cho 3 Database Primary
npx --prefix backend prisma generate --schema=backend/prisma/schema.prisma
```

Trên **Linux / macOS (Bash)**:
```bash
# Site 1: Central (Port 5431)
DATABASE_URL="postgresql://postgres:postgres@localhost:5431/wms_central_db?schema=public" npx --prefix backend prisma db push --schema=backend/prisma/schema.prisma --skip-generate
DATABASE_URL="postgresql://postgres:postgres@localhost:5431/wms_central_db?schema=public" SITE_TARGET=CENTRAL NODE_PATH=./backend/node_modules ./backend/node_modules/.bin/ts-node --project backend/tsconfig.json --transpile-only distributed/scripts/seed-distributed.ts

# Site 2: Hà Nội (Port 5432)
DATABASE_URL="postgresql://postgres:postgres@localhost:5432/wms_hn_db?schema=public" npx --prefix backend prisma db push --schema=backend/prisma/schema.prisma --skip-generate
DATABASE_URL="postgresql://postgres:postgres@localhost:5432/wms_hn_db?schema=public" SITE_TARGET=HN NODE_PATH=./backend/node_modules ./backend/node_modules/.bin/ts-node --project backend/tsconfig.json --transpile-only distributed/scripts/seed-distributed.ts

# Site 3: TP.HCM (Port 5434)
DATABASE_URL="postgresql://postgres:postgres@localhost:5434/wms_hcm_db?schema=public" npx --prefix backend prisma db push --schema=backend/prisma/schema.prisma --skip-generate
DATABASE_URL="postgresql://postgres:postgres@localhost:5434/wms_hcm_db?schema=public" SITE_TARGET=HCM NODE_PATH=./backend/node_modules ./backend/node_modules/.bin/ts-node --project backend/tsconfig.json --transpile-only distributed/scripts/seed-distributed.ts

# Bước 4: Chạy Frontend
npm --prefix frontend run dev
```

---

### Cách 3: Chạy chế độ 1 Node cục bộ (chỉ 1 DB, không dùng cụm phân tán)

```bash
docker compose up -d
cd backend
npm install
cp .env.example .env   # Windows PowerShell: copy .env.example .env
npx prisma db push
npm run db:seed
npm run dev
```
Mở terminal thứ hai cho Frontend:
```bash
cd frontend
npm install
npm run dev
```

> **Lưu ý khi dừng hoặc reset hệ thống phân tán:**
> - Dừng cụm container (giữ nguyên dữ liệu volume): `.\stop-distributed.ps1` hoặc `docker compose -f docker-compose.distributed.yml down`
> - Dừng và **xóa sạch toàn bộ volume DB** để seed lại từ đầu: `docker compose -f docker-compose.distributed.yml down -v`

---

## 5. TÀI KHOẢN MẶC ĐỊNH & PHÂN QUYỀN

Hệ thống thiết kế gọn với **2 vai trò (`ADMIN` và `QUAN_LY_KHO`)** và **3 tài khoản mặc định** đại diện cho Trụ sở chính cùng 2 chi nhánh kho:

| Tài khoản | Mật khẩu | Mã NV | Vai trò (`Role`) | Chi nhánh (`maChiNhanh`) | Phạm vi thao tác |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `admin` | `Admin@123` | `ADMIN01` | `ADMIN` | `CENTRAL` | Toàn quyền trên Trụ sở chính (`:8000`) và có thể chuyển Site giám sát mà không cần đăng nhập lại |
| `kho_hn` | `Khohn@123` | `KHOHN01` | `QUAN_LY_KHO` | `KHO-HN` | Khóa cứng vào Site 2 – Kho Miền Bắc (`:8001`), điều hành và duyệt phiếu tại HN |
| `kho_hcm` | `Khohcm@123` | `KHOHCM01` | `QUAN_LY_KHO` | `KHO-HCM` | Khóa cứng vào Site 3 – Kho Miền Nam (`:8002`), điều hành và duyệt phiếu tại HCM |

*(Khi mở rộng thêm chi nhánh kho mới, Admin có thể tạo thêm tài khoản `QUAN_LY_KHO` trong mục **Quản lý Nhân sự**).*

---

## 6. CÁC TÍNH NĂNG PHÂN TÁN ĐÃ HOÀN THIỆN

1. **Phân mảnh ngang & Tự chủ chi nhánh (Site Autonomy):** Mỗi chi nhánh vận hành trên DB Primary riêng (`db_hn_primary`, `db_hcm_primary`); khi Site Chính tạm ngưng, chi nhánh vẫn nhập/xuất kho bình thường.
2. **Load Balancing & High Availability:** Mỗi site chạy 2 backend instance sau Nginx Round-Robin (`max_fails=3 fail_timeout=10s`); Header UI hiển thị trực tiếp node đang phục vụ.
3. **PostgreSQL Streaming Replication thật (3 cặp Primary – Replica):** Nhân bản WAL bất đồng bộ liên tục (`walreceiver`, `pg_basebackup`, Standby Read-only).
4. **Transactional Outbox + Dead Letter Queue (DLQ):** Mọi sự kiện đồng bộ ghi vào bảng `su_kien_dong_bo` trong cùng `$transaction` DB trước khi Outbox worker gửi sang Kafka (`MAX_RETRIES = 5`), tránh mất sự kiện (Dual-Write problem).
5. **Giao dịch phân tán SAGA liên Site có Bù trừ:** Điều chuyển kho `KHO-HN` $\leftrightarrow$ `KHO-HCM` thực hiện Phase 1 (trừ nguồn), Phase 2 (cộng đích) qua HTTP Load Balancer; tự động gọi Phase 3 (`/api/sync/saga/compensate`) hoàn trả nếu Site đích lỗi, theo dõi qua `sagaId` & `sagaStatus`.
6. **Đối soát Snapshot tự động mỗi 30 giây (Reconciliation):** `wms_sync_service` đối chiếu tồn kho thực tế từ HN/HCM về Site Chính qua `/api/sync/snapshot` và tự vá sai lệch qua `/api/sync/apply-stock`.
7. **Hóa đơn & Tổng hợp Cuối ngày qua Kafka + Xuất CSV:**
   - Tại Site con: tự động tổng hợp các phiếu Nhập/Xuất đã `APPROVED` (không đồng bộ phiếu `PENDING`), hỗ trợ lọc loại phiếu, lọc ngày, nút **`Chốt & Đồng bộ Hóa đơn ngay`** (và tự động chốt đẩy dữ liệu ngày cũ sang ngày mới lúc `00:00` giờ VN nếu nhân viên quên đẩy thủ công).
   - Tại Site chính: nhận tổng hợp cuối ngày qua topic `wms.invoice.eod` (idempotent theo `(maKho, ngayBaoCao)`), gộp cả đơn duyệt trực tiếp tại Site Chính, và xuất file **CSV UTF-8 BOM** chuẩn Excel tiếng Việt.
8. **Nhất quán Cảnh báo tồn kho & Danh mục:** Thêm sản phẩm với nhà cung cấp nhập tự do tự tạo `NhaCungCap` và đồng bộ sang cả 3 Site; cảnh báo tồn kho (`DUOI_MUC_TOI_THIEU`, `HET_HANG`, `VUOT_MUC_TOI_DA`) được đồng bộ nhất quán giữa Site con và Site Chính.
9. **Distributed Tracing & Monitoring:** Hỗ trợ header `x-trace-id` (`tr-...`) xuyên suốt HTTP $\rightarrow$ SAGA $\rightarrow$ Kafka $\rightarrow$ Sync Service và các endpoint giám sát:
   - `GET http://localhost:8000/api/system/node-status`
   - `GET http://localhost:8000/api/system/metrics` (hoặc trực tiếp `:5001`..`:5006`)
   - `GET http://localhost:5055/sync/status`, `:5055/kafka/events`, `:5055/kafka/dlq`, `:5055/metrics`

---

## 7. TÓM TẮT KẾT QUẢ KIỂM THỬ CHỊU LỖI & HIỆU NĂNG

Hệ thống đã được kiểm thử thực nghiệm qua 7 kịch bản đánh giá phân tán:
- **App Failover (Nginx LB):** Dừng nóng `central_app_1` $\rightarrow$ `6/6` request vẫn trả HTTP `200` qua `central_app_2`, tự phục hồi Round-Robin sau `fail_timeout=10s`.
- **Partition Tolerance & Reconciliation:** Tắt hoàn toàn Site Chính, chi nhánh HN vẫn duyệt phiếu thành công (`30` $\rightarrow$ `32`), DLQ giữ sự kiện và tự vá về Site Chính trong `154 ms` sau khi khôi phục.
- **Kafka Downtime & Outbox DLQ:** Tắt `wms_kafka`, giao dịch kho HN vẫn commit (`32` $\rightarrow$ `33`), Outbox giữ sự kiện qua `5` lần retry vào DLQ rồi phát bù sạch khi Kafka bật lại.
- **SAGA liên Site & Compensation:** Thành công `COMMITTED` (`HN 33→31`, `HCM 28→30`) và tự động bù trừ `COMPENSATED` khi Site đích lỗi (`HN 31→29→31`, chung `traceId`).
- **Streaming Replication:** Cả 3 cặp DB đạt trạng thái `streaming | async` (`replay_lag = 0`), nhân bản tức thì và Replica chặn ghi `read-only transaction`.
- **Hóa đơn EOD & Idempotency:** Không phát sinh hóa đơn cho đơn `PENDING`; chốt EOD 2 lần liên tiếp cho cùng ngày không nhân đôi tổng tiền.
- **Tải song song (`lb_central` `:8000`):** Đạt **`730.64 req/s`** với 200 request song song (`0%` lỗi, phân tải `50/50` giữa 2 node) và **`212.92 req/s`** với 100 truy vấn DB có JWT (`0%` lỗi).
