# MotorOps — Phase 1 Frontend Workspace

MotorOps is a standalone light-theme industrial engineering and SCADA workspace application built for **Electrical Enterprises**.

> **Phase 1 Notice (`DEMO MODE — SIMULATED DATA`):**  
> This build runs completely standalone with simulated telemetry and demo data. No backend services, Supabase, Google Sheets, or ESP32 hardware connections are active yet.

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
