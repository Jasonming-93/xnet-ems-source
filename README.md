# X-NET EMS (Enterprise Management System)
![Release](https://img.shields.io/badge/release-v1.0.0--enterprise-brightgreen.svg)
![Status](https://img.shields.io/badge/status-production--ready-blue.svg)

X-NET EMS is a high-performance, real-time GIS network monitoring and asset management platform based on the foundational framework of Uptime Kuma.

## [Screenshot Placeholder]
*(Include a screenshot of the GIS Interface and Asset Drawer here)*

## Architecture Overview
The system relies on a non-intrusive 4-layer architecture:
1. **Core Layer**: Express + SQLite backend handling traditional ping/TCP polling.
2. **Production Reliability Layer**: Upgraded socket channels with Sequence Tracking, Stale Packet Drop, and Reconnect Isolation.
3. **Realtime Client Layer**: A heavily optimized Vue.js frontend utilizing O(1) `MarkerRegistry` for zero-flicker incremental rendering.
4. **Business & Operations Layer**: Fully decoupled `DeviceAssetService` for scalable metadata injection, bulk updates, and CSV operations.

## Key Features
- **Real-Time GIS Visualization**: See thousands of network endpoints ping and shift on a Leaflet map simultaneously without browser locks.
- **Incremental Rendering**: Only updates the precise pixels that changed. Goodbye render storms.
- **Enterprise Asset Management**: Full lifecycle tracking of assets via independent `device_assets` schema. Includes Auditing and Maintenance logs.
- **Auto-Recovery & Safeguards**: Recovers from critical errors automatically. Backs up SQLite before major imports.

## Technology Stack
- **Frontend**: Vue 3, Leaflet.js, Bootstrap 5
- **Backend**: Node.js, Express.js, Socket.io
- **Database**: SQLite (managed via Redbean-Node & Knex)
- **Tooling**: Vite

## Deployment Methods
Please refer to the [DEPLOYMENT_GUIDE.md](./DEPLOYMENT_GUIDE.md) for step-by-step instructions. Includes PM2 & Nginx recommendations.

## GIS & Asset Features Summary
- **GIS**: Draggable monitors, topology routing, state-driven SVG pins, double-track consistency guards.
- **Asset**: One-to-one monitor associations, Dry-Run CSV imports, multi-field metadata, rollback protection.
