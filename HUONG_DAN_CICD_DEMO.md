# HƯỚNG DẪN TRIỂN KHAI & DEMO CI/CD TRÊN VIRTUALBOX VM (`SELF-HOSTED` RUNNER)

Tài liệu gọn nhất để demo bài **"Xây dựng pipeline CI/CD hoàn chỉnh cho một ứng dụng web"** chạy trên **Ubuntu VM nội bộ qua VirtualBox**, không cần VPS hay IP Public:
- Stage `1. Build` $\rightarrow$ `2. Test` $\rightarrow$ `3. Security Scan` $\rightarrow$ `4. Push Image (GHCR)` chạy trên GitHub Cloud (`ubuntu-latest`).
- Stage `5. Deploy` chạy trực tiếp trên **Ubuntu VirtualBox VM** (`runs-on: self-hosted`) thông qua [ci-cd.yml](.github/workflows/ci-cd.yml) và [docker-compose.prod.yml](docker-compose.prod.yml).

---

## 1. Cấu hình GitHub & Cài đặt một lần trên Ubuntu VirtualBox VM

### 1.1. Bật quyền cho GitHub Actions (Không cần tạo thêm Secret nào)
Pipeline sử dụng sẵn `GITHUB_TOKEN` tự động của GitHub (không cần `VM_HOST`, `VM_USER`, `VM_SSH_KEY`, `GHCR_PAT`). Chỉ cần kiểm tra 1 mục trên Repo:
- Vào repo `https://github.com/TRANQUANGMINH3011/PTUDPT` $\rightarrow$ **Settings** $\rightarrow$ **Actions** $\rightarrow$ **General** $\rightarrow$ mục **Workflow permissions** $\rightarrow$ chọn **Read and write permissions** $\rightarrow$ **Save**.

### 1.2. Chỉnh Port Forwarding trên VirtualBox (để Chrome trên Windows mở được Web trong VM)
1. Vào **Settings** của máy ảo Ubuntu trong VirtualBox $\rightarrow$ **Network** $\rightarrow$ **Adapter 1** (để **`NAT`**).
2. Mở **Advanced** $\rightarrow$ **Port Forwarding** $\rightarrow$ thêm 1 rule mới:
   - `Name`: `web` | `Protocol`: `TCP` | `Host IP`: `127.0.0.1` | **`Host Port`: `8085`** | **`Guest Port`: `80`**

### 1.3. Cài Docker & GitHub `self-hosted` Runner trong Ubuntu VM
Mở Terminal trong Ubuntu VM và chạy:

```bash
# 1. Cài Docker Engine & Docker Compose plugin
sudo apt-get update
sudo apt-get install -y ca-certificates curl
curl -fsSL https://get.docker.com | sudo sh
sudo usermod -aG docker $USER
newgrp docker

docker --version && docker compose version
```

2. Đăng ký máy ảo làm runner:
   - Trên GitHub vào **Settings** $\rightarrow$ **Actions** $\rightarrow$ **Runners** $\rightarrow$ **New self-hosted runner** $\rightarrow$ chọn **Linux** (`x64`).
   - Copy các lệnh trong mục **Download** và **Configure** trên màn hình GitHub dán vào Terminal của Ubuntu VM (lúc `./config.sh` hỏi thì nhấn **Enter** liên tục để giữ mặc định).
   - Bật chạy ngầm để VM tự nhận lệnh từ GitHub:
     ```bash
     sudo ./svc.sh install
     sudo ./svc.sh start
     ```
   - F5 lại trang **Runners** trên GitHub thấy trạng thái xanh **`Idle`** là xong.

*(Lưu ý: Stage 5 tự động copy `docker-compose.prod.yml` và `.env.prod.example` vào `~/ptudpt` trên VM ở lần chạy đầu tiên; sau lần deploy đầu tiên, bạn chạy **1 lần duy nhất** lệnh tạo bảng PostgreSQL trên VM):*
```bash
cd ~/ptudpt
docker compose -f docker-compose.prod.yml exec backend npx --yes prisma@5.22.0 db push
```
Sau đó mở Chrome trên **Windows** tại **`http://localhost:8085`** để vào ứng dụng.

---

## 2. Kịch bản Demo Case 1 — CI tự động chặn lỗi ở stage `Test`

**Mục tiêu:** Chứng minh khi unit test sai, pipeline dừng ngay ở stage `2. Test`, không đẩy image lỗi lên GHCR và không đè bản đang chạy trên VirtualBox VM.

1. Mở [response.util.test.ts](backend/src/utils/response.util.test.ts), sửa cố ý 1 dòng assertion sai (ví dụ đổi `expect(statusSpy).toHaveBeenCalledWith(200);` thành `expect(statusSpy).toHaveBeenCalledWith(201);`).
2. Commit và push lên `main`:
   ```powershell
   git add backend/src/utils/response.util.test.ts
   git commit -m "test: demo CI chan loi unit test o stage Test"
   git push origin main
   ```
3. Mở tab **Actions** trên GitHub:
   - **`1. Build Application`**: Xanh (`PASS`).
   - **`2. Test & Typecheck`**: **ĐỎ (`FAIL`)** tại `vitest run`.
   - **`3. Security Scan`**, **`4. Push Image`**, **`5. Deploy to VirtualBox VM`**: Bị bỏ qua (**Skipped**).
4. Kiểm tra tab **Packages** (GHCR) không có bản build mới và web `http://localhost:8085` vẫn chạy bản cũ bình thường.

---

## 3. Kịch bản Demo Case 2 — Full CI/CD Pass 5/5 Stage & Tự động Deploy lên VirtualBox VM

**Mục tiêu:** Chứng minh từ lúc `git push` trên Windows $\rightarrow$ tự build, test, scan Trivy, push GHCR $\rightarrow$ tự cập nhật giao diện Web chạy trong VirtualBox VM.

1. Khôi phục dòng test sai trong [response.util.test.ts](backend/src/utils/response.util.test.ts) về lại `200`.
2. Sửa một dòng chữ dễ thấy trên giao diện trong [Header.tsx](frontend/src/components/Header.tsx):
   - Dòng `102` (khi đã đăng nhập): đổi `Chi nhánh:` thành `Chi nhánh [CI/CD Live]:`
   - Hoặc dòng `248` (nút lúc chưa đăng nhập): đổi `Đăng nhập hệ thống` thành `Đăng nhập hệ thống (CI/CD Live)`
3. Commit và push lên `main`:
   ```powershell
   git add backend/src/utils/response.util.test.ts frontend/src/components/Header.tsx
   git commit -m "feat: cap nhat Header demo Full CI/CD deploy len VirtualBox VM"
   git push origin main
   ```
4. Theo dõi trên GitHub **Actions**: đủ 5 stage chuyển màu **Xanh** lần lượt (`Build` $\rightarrow$ `Test` $\rightarrow$ `Security Scan (Trivy)` $\rightarrow$ `Push Image` $\rightarrow$ `Deploy to VirtualBox VM`).
5. Kiểm tra kết quả:
   - Tab **Packages** trên GitHub: 3 image `ptudpt-backend`, `ptudpt-frontend`, `ptudpt-sync-service` vừa được đẩy tag `:latest` & `:<sha>`.
   - Mở trình duyệt Windows tại **`http://localhost:8085`** và bấm **F5**: thấy ngay chữ **`[CI/CD Live]`** xuất hiện trên Header.
