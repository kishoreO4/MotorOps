# MotorOps — Localhost Update & System Status

**Last Updated:** 2026-12-01  
**Workspace:** `c:\MotorOps`

---

## 1. Local Deployment & Always-On Startup
MotorOps now runs as an always-available persistent local service (starts automatically on Windows logon via Scheduled Task **`MotorOpsLocalServer`** and never fails with port conflicts if started again):

| How You Open It | Target / Command | What Happens |
| :--- | :--- | :--- |
| **Any Browser Anytime** | `http://localhost:4000` or `http://localhost:5173` | Backend (`node dist/server.js`) serves API, WebSocket `/ws`, and the compiled UI (`dist/`) directly on `:4000`; Vite preview runs on `:5173`. |
| **Double-Click Launcher** | [Start-MotorOps.bat](file:///c:/MotorOps/Start-MotorOps.bat) | Checks `:4000` & `:5173`, builds if needed, starts only missing services hidden in background, and opens the browser. |
| **One-Command CLI** | `npm start` | Same port-safe launcher via [start-motorops.ps1](file:///c:/MotorOps/scripts/start-motorops.ps1). |
| **Offline Fallback** | Open frontend without backend running | Automatically switches to standalone simulation + offline login (`resident`/`user123` or `manager`/`admin123`). |
| **Re-register Auto-Start** | [enable-autostart.ps1](file:///c:/MotorOps/scripts/enable-autostart.ps1) | Registers Windows logon Scheduled Task `MotorOpsLocalServer`. |
| **ESP32 Telemetry & Config Bridge** | `POST /api/hardware/telemetry`<br>`GET /api/systems/BLK-CENTRAL/esp-config` | Target block: `BLK-CENTRAL` (`Central Block`) on port `4000`. |

> Note: You can also point mobile/desktop clients to a custom LAN or cloud backend URL in **Settings → Integrations → Backend API & WebSocket Server URL**.

---

## 2. Authentication & Demo Credentials (`scrypt` + `JWT`)
Authentication uses Node `scrypt` password hashing and HS256 JWT tokens (`POST /api/auth/register`, `POST /api/auth/login`, `GET /api/auth/me`):

| Account Type | Username | Password | Server Role Enforcement |
| :--- | :--- | :--- | :--- |
| **Normal User** | `resident` | `user123` | Changing Admin-configured valves/schedules/quotas raises an `ADMIN_SETTING_OVERRIDE` alert. |
| **Admin / Manager** | `manager` | `admin123` | Full configuration control; updates Admin baseline and resets house quota cutoffs. |

Custom accounts can also be created on the login screen via the **Create Account** tab.

---

## 3. Current Implemented Capabilities
- **Apartment Complex Architecture:** 5 simplified blocks (`Central Block`, `North Block`, `South Block`, `East Block`, `West Block`), 10 tanks (`Ground Sump` + `Roof`), and 25 houses (`5` floors/houses per block).
- **Home Workspace Extensions (`Home`):**
  - `Home Overview` (`/`): Complex KPIs, block cards, per-block **Total Water Consumption by House**, scheduled valve overview, active rule alerts, and hardware health.
  - `House Usage & Limits` (`/water-usage`): Per-house flow rate (`L/min`), short-window draw (`120 L` limit), total consumption (`L`), quota assignment, `CUTOFF · 0 L/min` enforcement, and test actions (`Burst +125 L`, `Draw to Limit`, `Reset Limit`).
  - `Scheduled Valves & WLC` (`/schedules`): Individual open/close schedules for `VLV-101` (Suction), `VLV-102` (Transfer), and `VLV-103` (House Supply), combined with WLC, Cyclic, and Pump Schedule rules.
  - `Equipment & Nodes` (`/equipment`): Inventory for `CTRL-C-01` ESP32 node, drive motor, pump, and block tank systems.
- **Strict Two-Rule Alerts (`/alerts`):** Zero pre-populated fake alarms. Alerts only fire on:
  1. Excess short-period house water usage / quota cutoff (`EXCESS_WATER_USAGE`).
  2. A Normal User modifying an Admin/Manager-configured setting (`ADMIN_SETTING_OVERRIDE`).
- **Automated Quota Reports & Analytics (`/reports`, `/analytics`):**
  - Houses exceeding the `120 L` short-window threshold receive an `Excess Usage Notice` report (`Action Required`) and exportable live CSV data.
  - Analytics computes complex totals, overhead reserves, specific pumping energy (`kWh/kL`), block comparison bars, and house consumption directly from deterministic/measured values (no `Math.random()`).
- **ESP32 Firmware & EEPROM Persistence:** `firmware/motorops_esp32_central/motorops_esp32_central.ino` stores config + version (`PersistedConfig` + CRC16) in ESP32 NVS Flash (`Preferences`) so operating modes, valves, and timers survive power outages.
- **Recent UI & Build Fixes:** Uploaded shield emblem (`public/gsv-logo.png`), `VLV-103` SVG placement & animation clamp, `Ctrl K` badge removed from search, normal cursor restored, fixed `Default Facility` select styling in Settings, relative Vite bundling (`base: './'`), `ErrorBoundary`, and iOS/Android safe-area padding.

---

## 4. Local Database & Environment Files
- **Local Persistence File:** `backend/data/store.json` (Schema v4 — stores users, block telemetry, trends, valve logs, alarms, reports, and settings).
- **Optional Cloud DB & Security Env Template:** `backend/.env.example` (`JWT_SECRET`, `HARDWARE_DEVICE_KEY`, `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `CORS_ORIGIN`).

---

## 5. Standard Verification Commands
```powershell
npm run lint
npm run build
npm run build:backend
```
