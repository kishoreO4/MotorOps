# MotorOps Universal IoT Architecture & Setup Guide

MotorOps supports **ESP32, ESP8266, Arduino UNO, Arduino Mega, Arduino Nano**, **Wi-Fi / HTTP / HTTPS / MQTT / USB Serial**, **wireless OTA updates** (with automatic capability guards for AVR Arduino boards), **multi-provider database switching** (`Local SQLite/JSON`, `MySQL`, `Supabase`, `Firebase`, `Google Sheets`), and **offline sync queues** — ready for both the **Web UI** and **Flutter (Android, iOS, macOS, Windows)** apps.

---

## 1. Existing Node Backend (`:4000`) & Web UI (`:5173`)
- Node API & WebSocket server: [backend/src/server.ts](backend/src/server.ts)
- Universal Board HAL: [backend/src/hardware/boardProfiles.ts](backend/src/hardware/boardProfiles.ts)
- Cloud Sync & Offline Queue: [backend/src/db/cloudAdapters.ts](backend/src/db/cloudAdapters.ts)
- OTA Update Service: [backend/src/services/otaService.ts](backend/src/services/otaService.ts)

```powershell
npm --prefix backend run build
npm --prefix backend test
npm run build
```

---

## 2. Python FastAPI Universal Backend (`:8000`)
Located in [backend_fastapi/](backend_fastapi):
```powershell
python -m venv backend_fastapi\.venv
backend_fastapi\.venv\Scripts\pip install -r backend_fastapi\requirements.txt
Copy-Item backend_fastapi\.env.example backend_fastapi\.env
backend_fastapi\.venv\Scripts\uvicorn app.main:app --app-dir backend_fastapi --host 0.0.0.0 --port 8000
```
Interactive OpenAPI / Swagger docs (for Flutter client integration): `http://localhost:8000/docs` and `http://localhost:8000/openapi.json`.

Run FastAPI test suite:
```powershell
backend_fastapi\.venv\Scripts\pytest backend_fastapi\tests\test_api.py -v
```

---

## 3. Switching Database & Cloud Providers
Edit `.env` (`DB_PROVIDER` and `CLOUD_SYNC_PROVIDERS`):
- **Offline Local (Default)**: `DB_PROVIDER=local`
- **MySQL**: `DB_PROVIDER=mysql`, apply [backend/db/mysql_schema.sql](backend/db/mysql_schema.sql), set `MYSQL_HOST`, `MYSQL_USER`, `MYSQL_PASSWORD`, `MYSQL_DATABASE`.
- **Supabase**: `DB_PROVIDER=supabase`, apply [backend/db/schema.sql](backend/db/schema.sql), set `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`.
- **Firebase Realtime DB**: `DB_PROVIDER=firebase`, set `FIREBASE_DATABASE_URL`, `FIREBASE_AUTH_SECRET`.
- **Google Sheets**: Add `google_sheets` to `CLOUD_SYNC_PROVIDERS` (or `DB_PROVIDER`), set `GOOGLE_SHEETS_SPREADSHEET_ID` and `GOOGLE_SERVICE_ACCOUNT_JSON`. Tabs used: `Telemetry`, `ValveEvents`, `Alarms`, `Devices`, `OtaHistory`.
- Switch dynamically at runtime via `PUT /api/db/provider` and replay offline buffered writes via `POST /api/db/flush-offline`.

---

## 4. Universal Hardware & OTA Notes
- **ESP32 & ESP8266**: Native Wi-Fi, HTTP/MQTT, and wireless OTA via `/api/ota/releases`, `/api/ota/devices/{id}/deploy`, `/api/ota/download/{release_id}`, `/api/ota/devices/{id}/progress`.
- **Arduino UNO / Mega / Nano**: No native Wi-Fi or native wireless OTA. Connect via:
  1. **USB Serial COM Bridge** (`SERIAL_ENABLED=true`, `SERIAL_PORT=COM3` or `/dev/cu.usbserial*`), or
  2. **External Wi-Fi Bridge** (ESP-01 / ESP-Link connected to Serial).
  See [firmware/universal_controller/board_hal.h](firmware/universal_controller/board_hal.h) and [firmware/universal_controller/universal_controller.ino](firmware/universal_controller/universal_controller.ino).

---

## 5. Flutter Integration Notes (Android, iOS, macOS, Windows)
- Connect REST HTTP client (`dio` / `http`) to your server URL (`http://<LAN-IP>:8000` or `:4000` / HTTPS domain) with `Authorization: Bearer <jwt>`.
- Connect `web_socket_channel` to `ws://<LAN-IP>:8000/ws` (or `:4000/ws?token=<jwt>`) for live telemetry, OTA progress, and relay state updates.
- Fetch board definitions from `GET /api/hal/boards` so your Flutter app automatically knows safe GPIO pins, ADC pins, and OTA capabilities across Android/iOS/macOS/Windows without hardcoding board rules.

---

## 6. Creating a Project Backup Zip
Run anytime to generate a clean source backup in `backups/`:
```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\create-backup.ps1
```
