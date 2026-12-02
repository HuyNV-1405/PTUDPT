# ==============================================================================
# SCRIPT KHOI DONG HE THONG PHAN TAN WMS (3 SITES - 6 APPS - 3 LOAD BALANCERS)
# ==============================================================================

Write-Host "==================================================================" -ForegroundColor Cyan
Write-Host "KHOI DONG HE THONG QUAN LY KHO PHAN TAN WMS (DISTRIBUTED SYSTEM)" -ForegroundColor Cyan
Write-Host "==================================================================" -ForegroundColor Cyan

# 1. Khoi chay toan bo cum Container Docker
Write-Host "`n[1/3] Dang khoi dong cac cum Container qua Docker Compose..." -ForegroundColor Yellow
docker compose -f docker-compose.distributed.yml up -d --build

if ($LASTEXITCODE -ne 0) {
    Write-Host "[ERROR] Loi khi khoi chay Docker Compose!" -ForegroundColor Red
    exit 1
}

Write-Host "`n[2/3] Dang doi cac co so du lieu khoi dong san sang (10 giay)..." -ForegroundColor Yellow
Start-Sleep -Seconds 10
docker restart lb_central lb_hn lb_hcm | Out-Null

# 2. Khoi tao Schema va Seeding du lieu cho tung Site
if (-not (Test-Path ".\backend\node_modules\.bin\prisma.cmd")) {
    Write-Host "`nDang cai dat dependencies cho backend..." -ForegroundColor Yellow
    npm --prefix .\backend install
}

.\backend\node_modules\.bin\prisma.cmd generate --schema=./backend/prisma/schema.prisma | Out-Null

Write-Host "`n[3/3] Dang khoi tao CSDL & nap phan manh du lieu cho 3 Site..." -ForegroundColor Yellow

$env:NODE_PATH = (Resolve-Path ".\backend\node_modules").Path

# Seed Site 1: Central
Write-Host "   -> Dang thiet lap CSDL Site 1 (Tru so chinh - Cong 5431)..." -ForegroundColor White
$env:DATABASE_URL="postgresql://postgres:postgres@localhost:5431/wms_central_db?schema=public"
$env:SITE_TARGET="CENTRAL"
.\backend\node_modules\.bin\prisma.cmd db push --schema=./backend/prisma/schema.prisma --accept-data-loss
.\backend\node_modules\.bin\ts-node.cmd --project ./backend/tsconfig.json --transpile-only ./distributed/scripts/seed-distributed.ts

# Seed Site 2: HN
Write-Host "   -> Dang thiet lap CSDL Site 2 (Kho mien Bac - Cong 5432)..." -ForegroundColor White
$env:DATABASE_URL="postgresql://postgres:postgres@localhost:5432/wms_hn_db?schema=public"
$env:SITE_TARGET="HN"
.\backend\node_modules\.bin\prisma.cmd db push --schema=./backend/prisma/schema.prisma --accept-data-loss
.\backend\node_modules\.bin\ts-node.cmd --project ./backend/tsconfig.json --transpile-only ./distributed/scripts/seed-distributed.ts

# Seed Site 3: HCM
Write-Host "   -> Dang thiet lap CSDL Site 3 (Kho mien Nam - Cong 5434)..." -ForegroundColor White
$env:DATABASE_URL="postgresql://postgres:postgres@localhost:5434/wms_hcm_db?schema=public"
$env:SITE_TARGET="HCM"
.\backend\node_modules\.bin\prisma.cmd db push --schema=./backend/prisma/schema.prisma --accept-data-loss
.\backend\node_modules\.bin\ts-node.cmd --project ./backend/tsconfig.json --transpile-only ./distributed/scripts/seed-distributed.ts

Write-Host "`n==================================================================" -ForegroundColor Green
Write-Host "HE THONG PHAN TAN DA KHOI CHAY THANH CONG 100%!" -ForegroundColor Green
Write-Host "==================================================================" -ForegroundColor Green
Write-Host ""
Write-Host "DANH SACH DIEM TRUY CAP HE THONG (ENDPOINTS):" -ForegroundColor White
Write-Host "------------------------------------------------------------------" -ForegroundColor Gray
Write-Host "Site 1 (Tru so chinh - Tong hop): http://localhost:8000" -ForegroundColor Cyan
Write-Host "   - Load Balancer: Port 8000 (Dieu phoi central_app_1 & central_app_2)"
Write-Host "   - Database Primary: Port 5431 | Replica: Port 6431"
Write-Host ""
Write-Host "Site 2 (Kho mien Bac - Node HN):  http://localhost:8001" -ForegroundColor Cyan
Write-Host "   - Load Balancer: Port 8001 (Dieu phoi hn_app_1 & hn_app_2)"
Write-Host "   - Database Primary: Port 5432 | Replica: Port 6432"
Write-Host ""
Write-Host "Site 3 (Kho mien Nam - Node HCM): http://localhost:8002" -ForegroundColor Cyan
Write-Host "   - Load Balancer: Port 8002 (Dieu phoi hcm_app_1 & hcm_app_2)"
Write-Host "   - Database Primary: Port 5434 | Replica: Port 6433"
Write-Host ""
Write-Host "Message Broker: Apache Kafka: localhost:9092" -ForegroundColor Magenta
Write-Host "   - Topics: wms.inventory.events, wms.transfer.events, wms.sync.periodic, wms.invoice.eod" -ForegroundColor Gray
Write-Host ""
Write-Host "Dich vu dong bo lien Site (Kafka Sync Worker): http://localhost:5055/sync/status" -ForegroundColor Cyan
Write-Host "   - Xem stream su kien Kafka truc tiep: http://localhost:5055/kafka/events" -ForegroundColor Gray
Write-Host "Giao dien Frontend: http://localhost:5173 (Chuyen doi Site ngay tren Header)" -ForegroundColor Yellow
Write-Host "------------------------------------------------------------------" -ForegroundColor Gray
Write-Host "De mo giao dien Web, chay lenh: cd frontend; npm install; npm run dev" -ForegroundColor Green
