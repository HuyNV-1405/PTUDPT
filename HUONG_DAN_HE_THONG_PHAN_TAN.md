# TÀI LIỆU KIẾN TRÚC & HƯỚNG DẪN VẬN HÀNH HỆ THỐNG PHÂN TÁN (WMS)

Hệ thống Quản lý Kho hàng Phân tán (WMS) được thiết kế và triển khai theo **kiến trúc phân tán 3 Site** gồm **17 Docker container**:
- **Site 1: Trụ sở chính (`SITE_CENTRAL`)** – Quản lý Master Data, điều phối SAGA liên kho, tổng hợp tồn kho & Hóa đơn cuối ngày toàn quốc.
- **Site 2: Kho Miền Bắc – Node HN (`SITE_HN`)** – Phân mảnh dữ liệu `TON_KHO_HN` (`wms_hn_db`).
- **Site 3: Kho Miền Nam – Node HCM (`SITE_HCM`)** – Phân mảnh dữ liệu `TON_KHO_HCM` (`wms_hcm_db`).

---

## 1. SƠ ĐỒ KIẾN TRÚC TỔNG THỂ

```mermaid
flowchart TD
    subgraph CLIENT["Web Client - React/Vite (Port 5173 hoặc 3000/3001/3002)"]
        UI_HN["Giao diện Kho HN"]
        UI_HQ["Giao diện Trụ sở chính"]
        UI_HCM["Giao diện Kho HCM"]
    end

    subgraph SITE2["Site 2: Kho miền Bắc - Node HN"]
        LB_HN["Load Balancer HN (Nginx :8001)"]
        APP_HN1["hn_app_1 (:5003)"]
        APP_HN2["hn_app_2 (:5004)"]
        DB_HN_P[("db_hn_primary\nTON_KHO_HN (:5432)")]
        DB_HN_R[("db_hn_replica (:6432)")]
    end

    subgraph SITE1["Site 1: Trụ sở chính - Báo cáo tổng hợp"]
        LB_HQ["Load Balancer Central (Nginx :8000)"]
        APP_HQ1["central_app_1 (:5001)"]
        APP_HQ2["central_app_2 (:5002)"]
        DB_HQ_P[("db_central_primary\nwms_central_db (:5431)")]
        DB_HQ_R[("db_central_replica (:6431)")]
    end

    subgraph SITE3["Site 3: Kho miền Nam - Node HCM"]
        LB_HCM["Load Balancer HCM (Nginx :8002)"]
        APP_HCM1["hcm_app_1 (:5005)"]
        APP_HCM2["hcm_app_2 (:5006)"]
        DB_HCM_P[("db_hcm_primary\nTON_KHO_HCM (:5434)")]
        DB_HCM_R[("db_hcm_replica (:6433)")]
    end

    KAFKA["Apache Kafka KRaft (wms_kafka :9092)"]
    SYNC["Sync Worker & EOD Coordinator (wms_sync_service :5055)"]

    UI_HN --> LB_HN
    UI_HQ --> LB_HQ
    UI_HCM --> LB_HCM

    LB_HN --> APP_HN1 & APP_HN2
    LB_HQ --> APP_HQ1 & APP_HQ2
    LB_HCM --> APP_HCM1 & APP_HCM2

    APP_HN1 & APP_HN2 --> DB_HN_P
    APP_HQ1 & APP_HQ2 --> DB_HQ_P
    APP_HCM1 & APP_HCM2 --> DB_HCM_P

    DB_HN_P -.->|"WAL Streaming"| DB_HN_R
    DB_HQ_P -.->|"WAL Streaming"| DB_HQ_R
    DB_HCM_P -.->|"WAL Streaming"| DB_HCM_R

    APP_HN1 & APP_HCM1 -->|"Outbox Worker"| KAFKA
    KAFKA --> SYNC
    SYNC -->|"Apply Stock / EOD / Reconcile"| LB_HQ
    APP_HQ1 -.->|"SAGA HTTP + Trace ID"| LB_HN & LB_HCM
```

---

## 2. CÁC TÍNH CHẤT PHÂN TÁN ĐÃ TRIỂN KHAI

### 2.1. Phân mảnh ngang CSDL & Streaming Replication
- **`TON_KHO_HN` (`wms_hn_db`)** và **`TON_KHO_HCM` (`wms_hcm_db`)** lưu trữ vật lý độc lập tại từng Site, giúp mỗi chi nhánh tự chủ tác nghiệp ngay cả khi mất kết nối về Trụ sở chính.
- Mỗi DB Primary đều có 1 DB Replica dự phòng nóng qua **PostgreSQL Streaming Replication** (`pg_basebackup`, `wal_level=replica`, `hot_standby=on`).

### 2.2. Cân bằng tải & High Availability
- Mỗi Site có Nginx Reverse Proxy cân bằng tải **Round-Robin** (`max_fails=3 fail_timeout=10s`) giữa 2 instance Node.js:
  - Site 1: `lb_central` (`:8000`) $\rightarrow$ `central_app_1` & `central_app_2`
  - Site 2: `lb_hn` (`:8001`) $\rightarrow$ `hn_app_1` & `hn_app_2`
  - Site 3: `lb_hcm` (`:8002`) $\rightarrow$ `hcm_app_1` & `hcm_app_2`

### 2.3. Transactional Outbox, DLQ & Reconciliation 30s
- Biến động tồn kho, sản phẩm mới và tổng hợp Hóa đơn EOD được ghi vào bảng **`su_kien_dong_bo` (Outbox)** trong cùng DB transaction, sau đó worker gửi lên Kafka (tối đa `5` lần retry trước khi đưa vào Outbox DLQ).
- `wms_sync_service` duy trì DLQ retry tự động và chu kỳ **30 giây đối soát snapshot thật** (`/api/sync/snapshot`) giữa HN/HCM và Site Chính để tự vá mọi sai lệch do sự cố mạng.

### 2.4. Giao dịch phân tán SAGA liên Site
- Điều chuyển hàng từ `KHO-HN` sang `KHO-HCM` chạy qua `SagaTransferService` trên Site Chính:
  - **Phase 1:** Gọi HTTP `/api/sync/saga/reserve-deduct` sang `lb_hn` trừ tồn kho nguồn.
  - **Phase 2:** Gọi HTTP `/api/sync/saga/credit` sang `lb_hcm` cộng tồn kho đích.
  - **Phase 3 (Compensation):** Nếu Site đích lỗi hoặc vượt sức chứa, Coordinator tự động gọi `/api/sync/saga/compensate` về `lb_hn` hoàn trả hàng, cập nhật cột `sagaId` và `sagaStatus = COMPENSATED` trên `phieu_chuyen_kho`.

### 2.5. Apache Kafka Topics & Hóa đơn Cuối ngày (EOD)
- `wms.inventory.events`: Đồng bộ biến động tồn kho và danh mục sản phẩm mới (kèm Nhà cung cấp).
- `wms.transfer.events`: Theo dõi tiến trình SAGA liên kho.
- `wms.sync.periodic`: Lưu vết chu kỳ đối soát 30 giây.
- `wms.invoice.eod`: Chốt sổ & tổng hợp Hóa đơn (chỉ gồm phiếu Nhập/Xuất đã `APPROVED`) vào lúc `00:00` sang ngày mới (giờ Việt Nam, kèm đẩy bù ngày cũ chưa đồng bộ khi khởi động lại) hoặc bấm tay nút **`Chốt & Đồng bộ Hóa đơn ngay`**, hỗ trợ xuất CSV UTF-8 BOM cho Excel.

---

## 3. HƯỚNG DẪN KHỞI CHẠY & PHÂN ĐỊNH GIAO DIỆN CLIENT

### Khởi chạy nhanh trên Windows
```powershell
.\start-distributed.ps1
cd frontend
npm install
npm run dev
```

### 2 cơ chế phân định Site trên Frontend
1. **Tự động theo Tài khoản đăng nhập:**
   - `admin` / `Admin@123`: Đăng nhập vào Trụ sở chính (`:8000`), có thể chuyển đổi giữa 3 Site trên Header mà không cần đăng nhập lại.
   - `kho_hn` / `Khohn@123`: Khóa cứng vào Site 2 – Kho Miền Bắc (`:8001`).
   - `kho_hcm` / `Khohcm@123`: Khóa cứng vào Site 3 – Kho Miền Nam (`:8002`).
2. **Theo URL Query hoặc Cổng riêng biệt:**
   - URL: `http://localhost:5173/?site=central`, `?site=hn`, `?site=hcm`
   - Hoặc 3 cổng độc lập: `npm run dev:central` (`:3000`), `npm run dev:hn` (`:3001`), `npm run dev:hcm` (`:3002`).

---

## 4. CÁC KỊCH BẢN DEMO BẢO VỆ ĐỒ ÁN

1. **Cân bằng tải & Failover:** Mở tab bất kỳ, theo dõi badge Node trên Header đổi luân phiên `central_app_1` $\leftrightarrow$ `central_app_2`. Chạy `docker stop central_app_1` và tiếp tục thao tác $\rightarrow$ hệ thống vẫn phản hồi HTTP `200` qua `central_app_2`.
2. **Chịu lỗi chia cắt mạng:** Chạy `docker stop central_app_1 central_app_2`, đăng nhập `kho_hn` lập & duyệt phiếu nhập kho bình thường, kiểm tra DLQ tại `http://localhost:5055/kafka/dlq`. Khi bật lại Site Chính (`docker start ...; docker restart lb_central`), dữ liệu tự đồng bộ khớp lại sau tối đa `30s`.
3. **Outbox khi Kafka sập:** `docker stop wms_kafka` $\rightarrow$ duyệt phiếu ở HN vẫn thành công (`su_kien_dong_bo` giữ event), bật lại Kafka và xem Outbox tự phát bù.
4. **SAGA liên kho & Bù trừ:** Thực hiện chuyển kho `KHO-HN` $\rightarrow$ `KHO-HCM` trên Site Chính; thử `simulateFailureAtDest: true` hoặc vượt sức chứa ô đích để quan sát cơ chế bù trừ hoàn trả về HN.
5. **Hóa đơn & Chốt sổ EOD qua Kafka + Xuất CSV:** Vào tab **Hóa đơn & Tổng hợp**, lọc Phiếu nhập / Phiếu xuất, bấm **`Chốt & Đồng bộ Hóa đơn ngay`** tại Site con hoặc Site Chính, kiểm tra bảng tổng hợp theo ngày của 2 site và tải CSV mở trên Excel.
6. **Dừng hệ thống khi kết thúc:**
   ```powershell
   .\stop-distributed.ps1
   ```
