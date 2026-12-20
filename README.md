# MotorOps

**Water system monitoring and control** · React · TypeScript · Express · ESP32

Explore tank levels, pump controls and device pairing in a browser workspace. Start with simulated telemetry and keep physical controllers disconnected during evaluation.

## Run the connected workspace

Use a recent Node.js 22 release with npm. From the repository root, run `npm install` and `npm --prefix backend install`. Copy `backend/.env.example` to `backend/.env` before first start. Set separate random seed passwords for the operator and administrator. Configure JWT_SECRET and HARDWARE_DEVICE_KEY. Start `npm run dev:backend` and `npm run dev` in separate terminals. See [security and deployment](SECURITY.md) before connecting hardware.

## Architecture

The React context coordinates API calls and live updates. Express serves HTTP and WebSocket traffic. StateStore delegates persistence to JSON or SQLite repositories. Firmware exchanges measurements and device commands with the service. The Python FastAPI directory is a separate backend implementation.

Run `npm run lint`, `npm run build`, `npm run build:backend` and `npm --prefix backend test` before submitting a change. Include a simulated reproduction and any impact on physical outputs.

## Frontend demo

## Tech Stack

- React 19 + TypeScript + Vite
- Tailwind CSS v4 (`@tailwindcss/vite`)
- Framer Motion (restrained 150–250ms transitions, `prefers-reduced-motion` aware)
- Lucide React icons
- Recharts
- React Router

## Setup & Running Locally

Requirements: **Node.js 20+** and **npm 10+**

```bash
# 1. Install dependencies
npm install

# 2. Start the development server
npm run dev

# 3. Run type-check and production build
npm run build

# 4. Preview the production bundle locally
npm run preview
```

Optional environment placeholders are provided in `.env.example` for Phase 2 integration.

## Key Implemented Capabilities

- **Application Shell:** Collapsible sidebar with collapsed tooltips, facility selector, breadcrumb topbar, notifications popover, profile menu, and `Ctrl+K` / `Cmd+K` Command Palette search across pages, equipment, and projects.
- **Home (Workspace Overview):** Greeting, facility status, core metrics, primary equipment summary, active alerts preview, and activity log.
- **Equipment Inventory & Detail:** Searchable, filterable table of motors, pumps, tank systems, and ESP32 controllers with asset detail views.
- **Live Operations (SCADA):** Interactive SVG P&ID dual-tank transfer visualization (`TK-101`, `PMP-101 / MTR-101`, `VLV-101`, `TK-102`) with smooth water level updates, rotating pump impeller when running, green/red valve toggle with safety confirmation modal, animated pipe flow particles when flow is enabled, and live telemetry trend chart.
- **Alerts:** Filterable alarm table with working Acknowledge and Resolve demo interactions.
- **Supporting Pages:** Projects (with grid/list toggle and Create Project modal), Analytics (historical Recharts trends), Reports (CSV demo export), Documents (preview modal), and Settings.
