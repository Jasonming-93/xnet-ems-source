<div align="center">
  <img src="./public/logo-xnet-ems.svg" width="220" alt="X-NET EMS" />
  <h1>X-NET EMS</h1>
  <p>ISP Network Monitoring, Physical Asset Inventory &amp; GIS Topology Management System</p>
</div>

---

## Overview

**X-NET EMS** is a self-hosted network and physical asset monitoring platform built for ISP field operations. It unifies real-time ONU/PPPoE monitoring, MikroTik auto-discovery, physical asset inventory, regional status pages, and interactive GIS topology mapping in a single deployment.

- **Repository**: https://github.com/Jasonming-93/xnet-ems-source
- **License**: MIT (derived from Uptime Kuma under the MIT License; original copyright preserved in [LICENSE](./LICENSE))

## Key Features

- **MikroTik ONU & PPPoE Auto-Discovery**: Push-driven reporting endpoint (`/api/xnet/discovery/report`) with shared-secret authentication, automatic conflict-free ONU ledgering, MAC-change conflict review, PPPoE customer tracking, and MAC-to-SN auto-matching.
- **Per-Region Configurable Offline Thresholds**: Native Settings UI for default and per-region stale thresholds (e.g. Brookside 90s / default 660s) with immediate effect and per-monitor heartbeat interval respect.
- **Physical Asset Inventory & CSV Bulk Import**: Lifecycle management (`inventory` / `staging` / `deployed` / `maintenance` / `retired`), dry-run CSV import, one-click deploy with auto-filled presets, orphan monitor reuse, and clean unbind.
- **Unified Status Page & GIS Topology Map**: Auto-maintained `X NET` status page grouped by region, embedded interactive Leaflet canvas map with mobile touch marker dragging, cable path editing, and admin-only regional MikroTik root nodes (WinBox / WebFig).

## Quick Start (Docker Compose)

```bash
docker compose -f compose.xnet.yaml up -d --build
```

The web UI listens on port `3001` (`http://localhost:3001`) with persistent SQLite data stored in `./data`.

## Local Development

```bash
npm ci
npm run build
npm start
```

### Testing

```bash
node --test --test-force-exit test/backend-test/test-p0-audit-fixes.js test/backend-test/test-regional-stale-threshold.js
```

## Documentation

- [User Manual (中文)](./docs/USER_MANUAL.md)
- [MikroTik RouterOS 7 Discovery Script Template](./docs/mikrotik-onu-discovery.rsc)
