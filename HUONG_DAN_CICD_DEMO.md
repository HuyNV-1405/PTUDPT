# HƯỚNG DẪN TRIỂN KHAI & DEMO PIPELINE CI/CD (GITHUB ACTIONS $\rightarrow$ GHCR $\rightarrow$ VM)

Tài liệu tóm tắt nhanh các bước cấu hình và **2 kịch bản demo** phục vụ báo cáo đồ án **"Xây dựng pipeline CI/CD hoàn chỉnh cho một ứng dụng web"** dựa trên workflow [ci-cd.yml](.github/workflows/ci-cd.yml) và cấu hình triển khai [docker-compose.prod.yml](docker-compose.prod.yml).

---

## 1. Cấu hình GitHub Secrets & Cài đặt Ubuntu VM

### 1.1. Danh sách GitHub Repository Secrets
Vào repo trên GitHub $\rightarrow$ **Settings** $\rightarrow$ **Secrets and variables** $\rightarrow$ **Actions** $\rightarrow$ **New repository secret**, tạo đúng **4 secrets** sau:

| Tên Secret | Ý nghĩa | Giá trị mẫu / Cách lấy |
| --- | --- | --- |
| `VM_HOST` | Địa chỉ IP public (hoặc domain) của Ubuntu VM | VD: `103.xxx.xxx.xxx` |
| `VM_USER` | Tài khoản SSH trên VM | VD: `ubuntu` hoặc `root` |
| `VM_SSH_KEY` | **Private Key** SSH tương ứng với public key đã đặt trong `~/.ssh/authorized_keys` trên VM | Toàn bộ nội dung file `id_ed25519` / `.pem` (gồm cả dòng `-----BEGIN...` và `-----END...`) |
| `GHCR_PAT` | GitHub Personal Access Token (Classic) để VM đăng nhập & `docker pull` từ GHCR | GitHub **Settings** $\rightarrow$ **Developer settings** $\rightarrow$ **Personal access tokens (classic)** $\rightarrow$ tích quyền **`read:packages`** |

*(Lưu ý: `GITHUB_TOKEN` dùng ở stage `4. Push Image` được GitHub Actions tự cấp sẵn, không cần tạo tay).*

### 1.2. Cài đặt môi trường một lần duy nhất trên Ubuntu VM
SSH vào Ubuntu VM và chạy các lệnh sau:

```bash
# 1. Cài Docker Engine & Docker Compose plugin
sudo apt-get update
sudo apt-get install -y ca-certificates curl
curl -fsSL https://get.docker.com | sudo sh
sudo usermod -aG docker $USER
newgrp docker

# Kiểm tra Docker & Compose đã sẵn sàng
docker --version && docker compose version

# 2. Tạo thư mục triển khai khớp với APP_DIR trong ci-cd.yml ($HOME/ptudpt)
mkdir -p ~/ptudpt && cd ~/ptudpt
```

Trên máy cá nhân (Windows PowerShell), copy 2 file cấu hình triển khai lên VM:
```powershell
scp docker-compose.prod.yml <VM_USER>@<VM_HOST>:~/ptudpt/docker-compose.prod.yml
scp .env.prod.example <VM_USER>@<VM_HOST>:~/ptudpt/.env
```

Quay lại terminal trên VM chỉnh sửa mật khẩu trong `~/ptudpt/.env` (`nano ~/ptudpt/.env`), rồi kiểm tra quyền pull lần đầu (sau khi pipeline push image lần đầu hoặc đã có image trên GHCR):
```bash
cd ~/ptudpt
echo "<GHCR_PAT>" | docker login ghcr.io -u TRANQUANGMINH3011 --password-stdin
docker compose -f docker-compose.prod.yml pull
docker compose -f docker-compose.prod.yml up -d

# Tạo bảng PostgreSQL lần đầu tiên trên VM mới (chỉ cần chạy 1 lần lúc khởi tạo DB trống)
docker compose -f docker-compose.prod.yml exec backend npx --yes prisma@5.22.0 db push
```

---

## 2. Kịch bản Demo Case 1 — CI tự động chặn lỗi ở stage `Test`

**Mục tiêu:** Chứng minh khi code mới làm hỏng unit test, pipeline tự dừng ở stage **2. Test**, tuyệt đối **không** chạy `Scan`, **không** `Push` image lỗi lên GHCR, và hệ thống trên VM vẫn chạy bình thường.

1. Mở file `backend/src/utils/response.util.test.ts`, sửa cố ý 1 kỳ vọng sai (ví dụ đổi dòng `expect(statusSpy).toHaveBeenCalledWith(200);` thành `expect(statusSpy).toHaveBeenCalledWith(201);`).
2. Commit và push lên `main`:
   ```powershell
   git add backend/src/utils/response.util.test.ts
   git commit -m "test: demo CI chan loi unit test o stage Test"
   git push origin main
   ```
3. Mở tab **Actions** trên GitHub để trình chiếu trực tiếp:
   - Stage **`1. Build Application`**: xanh (`PASS` vì code vẫn biên dịch TS bình thường).
   - Stage **`2. Test & Typecheck`**: **ĐỎ (`FAIL`)** tại lệnh `npm test` (`vitest run`).
   - Các stage **`3. Security Scan`**, **`4. Push Image`**, **`5. Deploy to VM`**: bị bỏ qua (**Skipped**).
4. Mở tab **Packages** trên GitHub để xác nhận **không có image mới nào** được đẩy lên, và mở trình duyệt VM vẫn hoạt động nguyên trạng bản trước đó.

---

## 3. Kịch bản Demo Case 2 — Full CI/CD Pass 5/5 Stage & Tự động Deploy lên VM

**Mục tiêu:** Chứng minh quy trình tự động hoàn chỉnh từ **lúc `git push` $\rightarrow$ tự build/test/scan/push GHCR $\rightarrow$ tự cập nhật giao diện Web trên VM**.

1. Khôi phục dòng vừa sửa sai trong `backend/src/utils/response.util.test.ts` về đúng `200`.
2. Sửa một chữ dễ thấy trong `frontend/src/components/Header.tsx`:
   - Nếu đang ở màn hình **đã đăng nhập** (dòng `102`): đổi `Chi nhánh:` thành `Chi nhánh [CI/CD Live]:`
   - Hoặc ở nút **chưa đăng nhập** (dòng `248`): đổi `Đăng nhập hệ thống` thành `Đăng nhập hệ thống (CI/CD Live)`
3. Commit và push lên `main`:
   ```powershell
   git add backend/src/utils/response.util.test.ts frontend/src/components/Header.tsx
   git commit -m "feat: cap nhat tieu de Header demo Full CI/CD deploy"
   git push origin main
   ```
4. Theo dõi trên GitHub **Actions**:
   - Lần lượt cả 5 stage đều chuyển sang màu **Xanh**: `1. Build` $\rightarrow$ `2. Test` $\rightarrow$ `3. Security Scan (Trivy)` (mở log xem bảng CVE) $\rightarrow$ `4. Push Image` (3 job matrix `backend`, `frontend`, `sync-service`) $\rightarrow$ `5. Deploy to VM`.
5. Kiểm tra kết quả sau khi stage `5. Deploy` xanh:
   - Trên GitHub **Packages**: thấy đủ 3 package `ptudpt-backend`, `ptudpt-frontend`, `ptudpt-sync-service` vừa cập nhật tag `:latest` và `:<commit-sha>`.
   - Mở trình duyệt truy cập `http://<VM_HOST>` và bấm **F5**: thấy ngay chữ **`[CI/CD Live]`** xuất hiện trên thanh Header mà không cần thao tác tay trên server.
