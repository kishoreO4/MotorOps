# MotorOps — Project Understanding & AI Handoff Guide

**Workspace Root:** `c:\MotorOps`  
**Brand / Organization:** GSV Electrical Enterprises  
**Purpose:** Full-stack industrial SCADA & smart water-management platform for apartment blocks, storage tanks, motors/pumps, valves/flow lines, house-level water limits, and ESP/Arduino IoT controllers.

---

## 1. Architecture & Tech Stack

### Frontend (`c:\MotorOps\src`)
- **Framework:** React `19.3.1` + TypeScript (`~7.0.2`), bundled by Vite `8.4.0` (`npm run build` -> `dist/`).
- **Styling & UI:** Tailwind CSS v4 (`@tailwindcss/vite`), `lucide-react` icons, `framer-motion` animations (`<MotionConfig reducedMotion="user">`), `recharts` (`ResponsiveContainer`, bar/area charts), `react-zoom-pan-pinch` (`^4.4.0`) for SCADA schematic zoom/pinch/pan.
- **Routing:** `react-router-dom` v7 (`<BrowserRouter>`).
- **Global State & Live Sync:** `AppProvider` / `useApp()` in [src/app/AppContext.tsx](src/app/AppContext.tsx), backed by REST calls ([src/services/apiClient.ts](src/services/apiClient.ts)) + WebSocket (`/ws?token=<jwt>`) live updates, with deterministic empty/offline fallback from [src/data/demoData.ts](src/data/demoData.ts).

### Backend (`c:\MotorOps\backend`)
- **Runtime:** Node.js + Express `5.1.0` + `ws` `8.18.1` + TypeScript `5.8.2` (`npm --prefix backend run build` -> `backend/dist/`).
- **Core Files:**
  - [backend/src/server.ts](backend/src/server.ts) — REST API (`:4000`), WebSocket server (`/ws`), static fallback for `dist/`, and hardware/OTA/DB endpoints.
  - [backend/src/store/stateStore.ts](backend/src/store/stateStore.ts) — In-memory state machine (`StateStore`) + timing/WLC/protection/PLC-IO/custom-valve evaluators, persisted via [backend/src/db/jsonRepository.ts](backend/src/db/jsonRepository.ts) to `backend/data/store.json`.
  - [backend/src/hardware/boardProfiles.ts](backend/src/hardware/boardProfiles.ts) — Universal Board HAL & pin validation (`ESP32`, `ESP8266`, Arduino UNO/Mega/Nano capability profiles).
  - [backend/src/db/cloudAdapters.ts](backend/src/db/cloudAdapters.ts) & [backend/src/services/supabaseSync.ts](backend/src/services/supabaseSync.ts) — Pluggable database/cloud adapters (`local`, `mysql`, `supabase`, `firebase`, `google_sheets`).
  - [backend/src/services/wifiService.ts](backend/src/services/wifiService.ts) — Nearby Wi-Fi / `KVIP-VARMAN` AP discovery, SoftAP provisioning, `/api/device` + `/save_net` + `/reboot?force=1` flow.
  - [backend/src/services/otaService.ts](backend/src/services/otaService.ts) — OTA release storage (`backend/data/ota_releases`) & capability guards.
- **Secondary Python Backend (`backend_fastapi/`):** Optional FastAPI mirror (`:8000`) documented in [ARCHITECTURE_AND_SETUP.md](ARCHITECTURE_AND_SETUP.md).
- **Firmware (`firmware/`):**
  - [firmware/motorops_esp32_central/motorops_esp32_central.ino](firmware/motorops_esp32_central/motorops_esp32_central.ino)
  - [firmware/motorops_esp8266_node/motorops_esp8266_node.ino](firmware/motorops_esp8266_node/motorops_esp8266_node.ino)
  - [firmware/universal_controller/universal_controller.ino](firmware/universal_controller/universal_controller.ino) & [firmware/universal_controller/board_hal.h](firmware/universal_controller/board_hal.h)

---

## 2. Running, Testing & Deploying Locally

### Scheduled Task & Ports
- **Backend API + WebSocket:** `http://localhost:4000` (`node dist/server.js` inside `backend/`)
- **Frontend Vite Preview:** `http://localhost:5173` (`npx vite preview --host --port 5173 --strictPort`)
- **Startup Script:** [scripts/start-motorops.ps1](scripts/start-motorops.ps1) (invoked via `npm start`, `Start-MotorOps.bat`, or Windows Scheduled Task `MotorOpsLocalServer`).
- **Backup Script:** `powershell -ExecutionPolicy Bypass -File scripts/create-backup.ps1` -> writes timestamped source archive into `backups/`.

### Restarting After Code Changes (Important Windows Caveat)
Because the backend runs as `"C:\Program Files\nodejs\node.exe" dist/server.js` (without `MotorOps` in `CommandLine`), restart processes **by port** rather than filtering command lines by `MotorOps`:
```powershell
npm --prefix backend run build
if ($LASTEXITCODE -eq 0) { npm --prefix backend test }
if ($LASTEXITCODE -eq 0) { npm run lint }
if ($LASTEXITCODE -eq 0) { npm run build }
if ($LASTEXITCODE -eq 0) {
  Get-NetTCPConnection -LocalPort 4000,5173 -ErrorAction SilentlyContinue |
    Select-Object -ExpandProperty OwningProcess -Unique |
    Where-Object { $_ -gt 0 } |
    ForEach-Object { Stop-Process -Id $_ -Force -ErrorAction SilentlyContinue }
  Start-Sleep -Milliseconds 800
  schtasks /Run /TN "MotorOpsLocalServer"
}
```
> Note: Always use `; if ($LASTEXITCODE -eq 0) { ... }` in PowerShell instead of `&&`.

---

## 3. UI Routes & Key Features

Routes defined in [src/App.tsx](src/App.tsx) (wrapped in `SectionGuard` controlled by Admin Mod):
- `/` — [HomePage.tsx](src/pages/HomePage.tsx) (Workspace overview)
- `/water-usage` — [WaterUsagePage.tsx](src/pages/WaterUsagePage.tsx) (House consumption counters, burst alerts, short-window quota cutoff controls)
- `/schedules` — [ValveSchedulesPage.tsx](src/pages/ValveSchedulesPage.tsx) (Per-valve open/close schedule windows + WLC/Cyclic/Sequential/Schedule timing engine)
- `/equipment`, `/equipment/:id` — [EquipmentPage.tsx](src/pages/EquipmentPage.tsx), [EquipmentDetailPage.tsx](src/pages/EquipmentDetailPage.tsx)
- `/operations` — [LiveOperationsPage.tsx](src/pages/LiveOperationsPage.tsx) (Live telemetry cards, GPU-zoomable interactive SCADA schematic [WaterSystemDiagram.tsx](src/components/tanks/WaterSystemDiagram.tsx), block/house configuration, and **ESP PLC Input & Output Control** [EspPlcPanel.tsx](src/components/workspace/EspPlcPanel.tsx))
- `/energy` — [EnergyMonitoringPage.tsx](src/pages/EnergyMonitoringPage.tsx)
- `/analytics` — [AnalyticsPage.tsx](src/pages/AnalyticsPage.tsx) (Charts via [TelemetryChart.tsx](src/components/charts/TelemetryChart.tsx))
- `/alerts` — [AlertsPage.tsx](src/pages/AlertsPage.tsx)
- `/pair-device` — [PairDevicePage.tsx](src/pages/PairDevicePage.tsx)
- `/reports` — [ReportsPage.tsx](src/pages/ReportsPage.tsx)
- `/settings` — [SettingsPage.tsx](src/pages/SettingsPage.tsx) (Account credentials & workspace preferences)
- `/mod`, `/service-personnel` — [ModPage.tsx](src/pages/ModPage.tsx) (**Service Personnel / Admin Mod** console supporting `?tab=sections|options|tankValves|esp|pins|integrations`: Section visibility toggles, hidden options, **Valves & Flow**, **ESP Modules**, **ESP PLC I/O Assignment** via [EspPlcIoAssignmentPanel.tsx](src/components/workspace/EspPlcIoAssignmentPanel.tsx), and Integrations)

---

## 4. What We Built & Fixed So Far (Chronological Feature Summary)

1. **Zero-Fake Strict Empty State:**
   - Blocks, tanks, telemetry, energy, analytics, and alerts start clean (`0` values, empty house/log lists) rather than fabricated random data; analytics aggregates real configured houses per block ([AnalyticsPage.tsx](src/pages/AnalyticsPage.tsx), [TelemetryChart.tsx](src/components/charts/TelemetryChart.tsx)).
2. **Authentication, Profile Sync & `/mod` Unlock (`[seed account]` / `[retired]`):**
   - Fixed login/credential mismatch and admin profile update flow across [stateStore.ts](backend/src/store/stateStore.ts) (`updateUserProfile`), [server.ts](backend/src/server.ts) (`/api/workspace`, `/api/mod/unlock`), [SettingsPage.tsx](src/pages/SettingsPage.tsx), and seeded Admin/User credentials to `[seed account]` / `[retired]` in local store.
   - Sidebar shows Admin identity + expandable sections cleanly, and collapsed sidebar alignment ([BrandMark.tsx](src/components/workspace/BrandMark.tsx), [Sidebar.tsx](src/components/workspace/Sidebar.tsx)) was fixed.
3. **Service Personnel Valve & Flow Additions onto Tanks:**
   - Added a **Valves & Flow** tab in [ModPage.tsx](src/pages/ModPage.tsx) using dynamic block tank names via `getSystemTankPlacementChoices` ([tankPlacements.ts](src/utils/tankPlacements.ts)) and output-capable board pins.
   - Supported placements: `SOURCE_INLET`, `SOURCE_DRAIN`, `TRANSFER_BYPASS`, `RESERVE_INLET`, `RESERVE_OUTLET`, `ROOF_INLET`, `ROOF_OUTLET` (`VALVE`, `FLOW_LINE`, or `VALVE_AND_FLOW`).
   - Custom valves render directly on the tank SVG schematic with flange/nozzle stubs, animated flow particles, clickable open/close toggles, and quick strip pills.
4. **Library-Backed Tank Schematic Zoom, Pinch & Pan (`react-zoom-pan-pinch`):**
   - Replaced custom `wheel`/`touch`/`mouse` gesture handlers in [WaterSystemDiagram.tsx](src/components/tanks/WaterSystemDiagram.tsx) with `<TransformWrapper>` and `<TransformComponent>` (`react-zoom-pan-pinch` `^4.4.0`, range `100%`–`300%`).
   - Preserved the existing toolbar (`-`, live `%` readout, `+`, conditional `Reset` button), diagram layout, and interactive SVG clicks (`suppressClickAfterPan: true`).
   - Configured `wheel` with `smooth: true`, `step: 0.0025`, and predicate `activationKeys` (`Control` or `Meta`) so pointer-centered `Ctrl+Scroll` and trackpad pinch (`ctrlKey: true`) work smoothly without hijacking normal page scrolling (`wheel` without `Ctrl` leaves `defaultPrevented === false`).
   - Enabled 2-finger mobile pinch (`pinch={{ step: 5, allowPanning: true }}`) while keeping `touchAction: 'pan-y'` at `100%` and switching to `'none'` when zoomed (`> 101%`) so zoomed panning works smoothly without blocking unzoomed page scrolling.
   - Hoisted static library configs outside the component and memoized `panningConfig`/`wrapperStyle` on `isZoomed` so pump/flow animation re-renders do not re-trigger `TransformWrapper` prop updates.
5. **Runtime ESP PLC Input & Output Control:**
   - Built [EspPlcPanel.tsx](src/components/workspace/EspPlcPanel.tsx) inside [LiveOperationsPage.tsx](src/pages/LiveOperationsPage.tsx) backed by `/api/systems/:id/plc-io` (`PUT` for runtime control).
   - Displays saved inputs (`AUTO` / `FORCED` + `HW: HIGH/LOW` vs `No HW Report`) and outputs with honest hardware confirmation badges (`Confirmed`, `Queued`, `Offline`, `Unsupported FW` — never marking unsent/unconfirmed commands as confirmed hardware state), plus a **"Manage GPIO Assignments"** link to `/mod?tab=pins`.
6. **Board-Validated GPIO Input/Output Assignment (`ESP PLC I/O Assignment`):**
   - Authoritative pin capability matrix & validation in [boardProfiles.ts](backend/src/hardware/boardProfiles.ts) (`normalizeBoardPins`, `buildBoardPinCatalog`, `validateBoardPins`, `validateSinglePlcPin`) mirrored for UI validation in [boardPins.ts](src/utils/boardPins.ts) (`ESP32`, `ESP8266`, `RP2040_W`, `ARDUINO_UNO`, `ARDUINO_MEGA`, `ARDUINO_NANO`, `CUSTOM_MCU`).
   - Rejects duplicate pin aliases, reserved UART/SPI-flash pins, unsupported board pins, and `OUTPUT` assignments on input-only pins (e.g., ESP32 `GPIO34`–`GPIO39`, ESP8266 `A0`, Nano `A6`/`A7`) with HTTP `400` even if client UI validation is bypassed.
   - Enforces Admin/Mod authorization on `/api/mod/devices/:pairingCode/pins` and `BLOCK`-scoped `/api/hardware/devices/:pairingCode/pins`.
   - Bidirectional sync (`syncDevicePinsToSystem` in [stateStore.ts](backend/src/store/stateStore.ts)) keeps `device.pinAssignments` and the linked block's `plcChannels` consistent across saves, device pairing, `esp-config`, WebSocket updates, and server restarts.
   - Updated [motorops_esp32_central.ino](firmware/motorops_esp32_central/motorops_esp32_central.ino) and [universal_controller.ino](firmware/universal_controller/universal_controller.ino) with compatible `"supportsGpioIo":true`, `"gpioProtocolVersion":1`, `"gpioInputs"`, and `"gpioOutputs"` telemetry + dynamic `plcChannels` / `PLC_IO` sync, while marking legacy firmware devices cleanly as `UNSUPPORTED` for custom GPIO lines.
7. **Analytics & Live Telemetry Chart Fixes:**
   - Fixed chart sizing/axis scaling and empty-state bar/house breakdown rendering on `/analytics` and `/operations`.
8. **Flexible `1 Tank`, `2 Tanks`, and `3 Tanks` Configuration with User-Defined Tank Names:**
   - Removed hardcoded `"Single Storage"`, `"Sump + Roof"`, `"Sump + Reserve + Roof"`, `"Ground Sump"`, etc.
   - Users pick `1 Tank`, `2 Tanks`, or `3 Tanks` and define each tank's **Name / Designation** (`sourceName`, `reserveName`, `destName`) + **Capacity (L)** inside [BlockHouseModals.tsx](src/components/workspace/BlockHouseModals.tsx).
   - Fixed `<Modal />` ([Modal.tsx](src/components/ui/Modal.tsx)) via React `createPortal(..., document.body)` so opening `+ Add Block` from the sidebar never gets overlapped by the main schematic.
9. **9 Hydraulic Piping & Valve Models (`3 Models × 3 Tank Types`):**
   - Catalog defined in [src/utils/tankModels.ts](src/utils/tankModels.ts), typed in `TankHydraulicModel` ([src/types/domain.ts](src/types/domain.ts), [backend/src/types.ts](backend/src/types.ts)), visually selectable with mini SVG previews in [BlockHouseModals.tsx](src/components/workspace/BlockHouseModals.tsx), and rendered distinctly in [WaterSystemDiagram.tsx](src/components/tanks/WaterSystemDiagram.tsx):
     - **1 Tank:** `ONE_VALVE_FILL` (1 main valve `VLV-101 · Fill`), `TWO_VALVE_ISOLATION` (`VLV-101` + `VLV-102`), `FILL_WITH_BYPASS` (`VLV-101 · Fill` + `VLV-102 · Bypass` loop).
     - **2 Tanks:** `DUAL_TRANSFER` (`VLV-101` + `VLV-102`), `DUAL_SINGLE_VALVE` (`VLV-101` transfer only), `DUAL_BYPASS_FEED` (`VLV-101` riser + `VLV-102` tank-to-tank bypass line).
     - **3 Tanks:** `TRIPLE_CASCADE` (`T1 → Pump → T2 → T3`), `TRIPLE_DIRECT_SPLIT` (top parallel dual-drop header to both `T2` & `T3`), `TRIPLE_BYPASS_LOOP` (cascade + overhead `BYP · T1 → T3` bypass).
   - Updated `arePumpLineValvesOpen()` in [backend/src/store/stateStore.ts](backend/src/store/stateStore.ts) so single-main-valve and bypass models allow pump runs without requiring a closed bypass valve to be open.

---

## 5. Key API Endpoints ([backend/src/server.ts](backend/src/server.ts))

- **Auth & Workspace:** `POST /api/auth/login`, `POST /api/auth/register`, `GET /api/auth/me`, `PUT /api/auth/profile`, `GET /api/workspace`, `GET /api/blocks/directory`
- **Systems (Blocks & Houses):** `POST /api/systems`, `DELETE /api/systems/:id`, `POST /api/systems/:id/houses`, `DELETE /api/systems/:id/houses/:houseId`
- **Controls, Valves & PLC:** `POST /api/systems/:id/valves`, `POST /api/systems/:id/custom-valves/:valveId/state`, `POST /api/systems/:id/pump`, `POST /api/systems/:id/mode`, `POST /api/systems/:id/direction`, `PUT /api/systems/:id/auto-control`, `PUT /api/systems/:id/protection`, `POST/PUT/DELETE /api/systems/:id/plc-io`
- **Service Personnel / Admin Mod:** `POST /api/mod/unlock`, `GET/PUT /api/mod/config`, `PUT/DELETE /api/mod/modules`, `POST/DELETE /api/mod/systems/:systemId/valves`, `PUT /api/mod/devices/:pairingCode/pins`
- **Hardware, HAL & OTA:** `POST /api/hardware/announce`, `POST /api/hardware/heartbeat`, `POST /api/hardware/telemetry`, `POST /api/hardware/pair`, `PUT /api/hardware/devices/:pairingCode/pins`, `GET /api/hal/boards`, `GET /api/hal/boards/:boardType`, `POST /api/hal/validate-pins`, `GET/POST /api/ota/*`
- **DB Provider & Cloud Sync:** `GET /api/db/status`, `PUT /api/db/provider`, `POST /api/db/flush-offline`

---

## 6. Current Workspace State & Test Status

- **Live Workspace Data (`backend/data/store.json`):** Active seeded blocks (`BLK-T1-M1`, `BLK-T1-M2`, `BLK-T1-M3`, all valves `OPEN`) and user/admin accounts (`[seed account]` / `[retired]`). Preserve existing blocks/valves when running manual tests (clean up any temporary test blocks/modules created during UI checks).
- **Verified Checks:**
  - `npm --prefix backend run build` (`tsc`) — passed (`0` errors).
  - `npm --prefix backend test` (`tsx --test src/server.test.ts`) — `13/13` integration tests passing (covering ultrasonic math, auth/admin RBAC, block/house CRUD, telemetry/protection trips, Wi-Fi provisioning, ESP firmware v4, Admin Mod, HAL/DB/OTA, custom valves, ESP PLC I/O, all tank counts/custom names/`tankModel` gating, and GPIO pin validation/auth/persistence/commanded-vs-reported sync across restarts).
  - `npm run lint` (`oxlint`) — `0` errors (`1` pre-existing fast-refresh warning in `src/app/AppContext.tsx:2736`).
  - `npm run build` (`tsc -b && vite build`) — passed (`dist/` built cleanly).
  - Headless Chromium verification (`selenium-webdriver`) across desktop (`1280x800`) and mobile (`390x844`): confirmed `Ctrl+Wheel` and trackpad pinch zoom (`ctrlKey: true` small/large deltas) center around pointer position (`100%`–`300%`), plain wheel (`ctrlKey: false`) scrolls the page normally (`defaultPrevented: false`), zoomed mouse & single-finger touch pan work, 2-finger mobile pinch (`TouchEvent`) zooms cleanly without horizontal overflow (`horizontalOverflow: false`, `touchAction: pan-y` at 1x and `none` when zoomed), clicking SVG valve `VLV-101` while zoomed toggles `OPEN -> BLOCKED -> OPEN`, and `+`/`-`/`Reset` buttons work.
  - Latest backup archive: `backups/MotorOps-backup-2026-12-04_112222.zip`.
- **Browser / Device Limitations:**
  - Headless Chromium Selenium (`1280x800` / `390x844`) verified pointer-centered `WheelEvent`, `MouseEvent` drag-pan, button controls, and two-finger `TouchEvent` pinch via DOM event dispatch (`Input.dispatchMouseEvent`/`mouseWheel` in Chrome 158 headless CDP does not synthesize trackpad `ctrlKey` `WheelEvent`s to page listeners); physical macOS/Windows Precision Touchpad pinch and real iOS/Android Safari hardware touch responsiveness should be spot-checked on device if targeting Safari-specific gesture quirks.
  - The `"flash"` browser subagent hit HTTP `429` (`RESOURCE_EXHAUSTED`), so desktop/mobile Chromium checks were run directly via `selenium-webdriver`.
