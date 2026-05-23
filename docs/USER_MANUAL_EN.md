# X-NET EMS (Enterprise Management System) User Manual

This manual is designed to help network administrators, system operations engineers, and NOC (Network Operations Center) dispatchers quickly master the architecture design, core features, operational workflows, and daily maintenance guidelines of the X-NET EMS platform.

---

## Table of Contents
1. [System Overview](#1-system-overview)
2. [GIS Map & Network Topology Interaction Guide](#2-gis-map--network-topology-interaction-guide)
3. [Physical Inventory & Lifecycle Management](#3-physical-inventory--lifecycle-management)
4. [NOC Rapid Deployment Workflow](#4-noc-rapid-deployment-workflow)
5. [Bulk Data Import & Disaster Recovery](#5-bulk-data-import--disaster-recovery)
6. [Operations & Troubleshooting](#6-operations--troubleshooting)
7. [System Deployment & Environment Configuration](#7-system-deployment--environment-configuration)

---

## 1. System Overview

### 1.1 System Positioning and Focus
X-NET EMS (Enterprise Management System) is a high-performance, high-density, real-time GIS map and asset management platform designed specifically for network operations and monitoring scheduling. Built on top of the excellent open-source monitoring engine Uptime Kuma, X-NET EMS introduces a fully decoupled **Three-layer Data Architecture** while keeping the lightweight probe-based polling mechanism (Ping/TCP, etc.) intact.

X-NET EMS is not a bloated Enterprise Resource Planning (ERP) or CMDB system. It completely strips away non-operational workflows such as financial approvals, depreciation tracking, and multi-level procurement workflows. Its primary objective is to **"minimize the time it takes from registering a newly delivered device to launching a green monitoring state indicator."**

### 1.2 Key Architectural Highlights
*   **Three-Layer Asset Decoupling**: Separates physical devices (physical inventory layer), monitoring tasks (active instance layer), and geographic coordinates (spatial GIS layer).
*   **High-Performance GIS Engine**: Powered by Leaflet.js and HTML5 Canvas, supporting smooth, flicker-free, real-time status incremental rendering for over 5000+ network nodes.
*   **Physical Lifecycle Management**: Implements a strict state machine tracking devices from procurement, staging, deployment, maintenance, to retirement.
*   **Real-time WebSocket Hardening**: Socket.io channels are reinforced with strict sequence tracking (`_seq`, `_ts`) and message guards to prevent out-of-order execution and memory exhaustion during event storms.

---

## 2. GIS Map & Network Topology Interaction Guide

The GIS Map serves as the primary workspace for NOC operations, integrating physical coordinates, real-time connection status, and topology lines.

```
[GIS Rendering Pipeline]
Source (Uptime Kuma Core) ─► WebSocket Channel (Strict Sequence) ─► Store (Vuex)
                                                                       │
 Viewport Culling ◄───────── Spatial Index Tree (RBush) ◄──────────────┘
         │
         ▼
CanvasMarkerLayer Render (O(1) Incremental Updates) ─► Coordinate Positioning & Topology
```

### 2.1 UI Composition
1.  **Canvas Marker Layer (CanvasMarkerLayer)**: Replaces standard DOM-based Leaflet markers. All node indicators are drawn dynamically onto a single Canvas sheet, minimizing browser CPU and memory overhead during bulk updates.
2.  **Spatial Query & Hitting Collision (RBush Spatial Index)**: When a user clicks the map, the system performs a high-speed search using an R-Tree (RBush) to pinpoint the nearest node matching the click coordinates, opening its popup window.
3.  **Topology Line System (TopologyLineSystem)**: Draws data and power routing paths between devices on the map. This distinguishes **data cables** (fiber, ethernet) from **power cables**.

### 2.2 View Control & Performance Tuning
*   **Viewport Culling**: During redraw requests (`requestAnimationFrame`), the renderer automatically checks the map bounding box. Markers outside the visible screen are **not** rendered, saving GPU/CPU resources.
*   **Smooth Zooming**: Thanks to the `MarkerRegistry` and Canvas-based incremental updates, map zoom operations are smooth and flicker-free.
*   *Note*: Extremely deep zoom levels (Level 21+) might experience slight marker overlap artifacts on lower-end devices with limited GPU memory.

### 2.3 Single-Instance Popup System
*   **Memory leak prevention**: Only **one** active popup container is allowed to render globally at any given time.
*   Upon clicking a marker, the Vue-based `MapPopup.vue` is temporarily mounted to a single, lifecycle-managed container. It pulls metadata from the store, rendering the model, vendor, region, IP, MAC address, lifecycle status, and upstream nodes.
*   Closing the popup unmounts the Vue instance, releasing the DOM reference immediately.

---

## 3. Physical Inventory & Lifecycle Management

Decoupling physical devices from active monitoring instances ensures data integrity. Deleting a monitor from the network watchdog will never delete the physical asset's history.

### 3.1 Three-Layer Data Models
*   **Physical Layer (`inventory_assets` table)**: Manages physical attributes (SN, MAC, Vendor, Model) and lifecycle. Exists permanently until retired.
*   **Active Instance Layer (`monitor` table)**: Runs the active ping/polling task (UP=1, DOWN=0). Highly dynamic.
*   **Spatial GIS Layer (`monitor_assets` table)**: Manages GIS latitude/longitude, roles, cable connections, and topological path associations.

### 3.2 State Machine (Lifecycle State Machine)
The physical hardware lifecycle is governed by `lifecycle_state`. Transitions are strictly enforced:

```
        Procurement
             │
             ▼
      ┌─────────────┐       Staging Setup
      │  Inventory  ├───────────────►┌─────────────┐
      │ (In Stock)  │               │   Staging   │
      └──────┬──────┘               │ (Configuring)│
             │                      └──────┬──────┘
             │ Retired                     │
             │                             │ Deploy Activation
             │            Direct Deploy    ▼
             │       ┌───────────────►┌─────────────┐
             │       │                │  Deployed   │
             │       │                │ (In Service)│
             │       │                └──────┬──────┘
             │       │                       │
             │       │                       ├──────────────┐
             │       │                       ▼              │
             │       │               ┌─────────────┐        │ End of Life
             │       │  Repaired     │ Maintenance │        │ (Scrapped)
             │       └───────────────┤  (In Repair)│        │
             ▼                       └──────┬──────┘        ▼
      ┌─────────────┐                       │        ┌─────────────┐
      │   Retired   │◄──────────────────────┴────────┤   Retired   │
      │ (Obsolete)  │          Irreparable           │ (Obsolete)  │
      └─────────────┘                                └─────────────┘
```

*   **Safety Boundary**: Jumping from `Retired` back to any active state is strictly prohibited.
*   **Double-Guard Validation**:
    *   Frontend: The `ALLOWED_TRANSITIONS` lookup table hides invalid action buttons automatically.
    *   Backend: `InventoryAssetService.validateLifecycleTransition()` intercepts unauthorized API states.

---

## 4. NOC Rapid Deployment Workflow

For NOC (Network Operations Center) teams, continuous device enrollment and rapid deployment are key operational bottleneck areas. X-NET EMS streamlines this via the following features:

### 4.1 High-Density Inventory Panel
Accessed via the **Inventory** link in the navigation menu:
*   **Search-First Focus**: The page automatically focuses on the query box (`autofocus`) on mount. Operations can paste or scan MAC, SN, IP, or Model directly. The filter matches results instantly in-memory. An `✕` button appears to clear inputs with one click.
*   **Compact Rows**: Displays at least 25 records per viewport height on 1080p monitors. The primary row displays the MAC address, and the sub-row lists the Serial Number in secondary muted text.
*   **Three-State Indicators**:
    *   🟢 **Online**: State is `deployed` and the network monitor is `UP`.
    *   🔴 **Offline**: State is `deployed` but the network monitor is `DOWN` (unreachable).
    *   ⚪ **In Stock**: State is `inventory` or `staging`.

### 4.2 Scanner-Friendly Mass Enrollment
Specifically designed for bulk hardware intakes:
1.  **Model Locking**: Toggling "Continuous Mode" locks the Device Model and Vendor fields, preventing them from clearing upon submission.
2.  **Auto-Refocus**: When the barcode scanner submits (triggers `Enter`), the system clears the MAC/SN fields but **immediately refocuses on the MAC input field** for the next scan.
3.  **Inline Feedback**: Successfully saved entries trigger an inline feedback bar (`✅ AA:BB:CC... enrolled` with an `[Undo]` button), avoiding disruptive popups.

### 4.3 One-Click Deploy & Unbind
#### Deployment
Clicking **[Deploy]** on an available inventory row guides the user to `EditMonitor.vue` with automated parameters:
*   **Smart Name Generation**: Auto-generates a friendly name based on `Asset Code > Model-Index > Vendor-MAC_Suffix`.
*   **IP Pre-filling**: Pulls `last_known_ip` from the asset's notes if available.
*   **Smart Monitor Type**: Recommends `ping` for cameras, IPCs, and Mikrotik switches, and `http` for servers.
*   **Redirect & Highlight**: Saving the monitor redirects the user back to the Inventory screen (instead of the monitor details page) and highlights the deployed row in soft yellow for 3 seconds.

#### Safety Unbinding
Clicking **[Unbind]** on an active row disassociates the inventory asset from the monitor, resetting its status to `staging`:
*   **Safety Rule**: Unbinding **never** deletes the `monitor` instance, **never** removes the GIS coords or cable connections, and **never** drops the historical ping logs. It simply unlocks the physical asset record for replacement.

---

## 5. Bulk Data Import & Disaster Recovery

### 5.1 Bulk CSV Format
Operations can mass-load devices using a standard CSV file.

#### CSV Template Structure
```csv
asset_code,mac_address,serial_number,vendor,device_model,last_known_ip
ASSET-001,00:11:22:33:44:55,SN-998822,Cisco,C9200-24T,192.168.1.10
ASSET-002,00:11:22:33:44:66,SN-998823,Mikrotik,RB750Gr3,192.168.1.11
```

#### The 3-Step Import Safety Net
1.  **Dry-Run Validation**: Before writing to disk, the parser runs a simulation. Any invalid MAC format, duplicate keys, or missing fields aborts the import and returns exact line errors.
2.  **UpgradeGuard Pre-Backup**: Once validation passes, the system copies `kuma.db` to `data/asset_backups/` right before executing the SQL transaction.
3.  **Audit Registration**: Writes a successful import event into the security log (`inventory_asset_audit_log`).

### 5.2 Manual Backup & Rollback
If bad data was imported or a database file corrupts:

#### Manual Backup
```bash
cp data/kuma.db data/kuma_manual_backup.db
```

#### Restoration Procedure
1.  Stop the application:
    ```bash
    pm2 stop xnet-ems
    ```
2.  Locate the snapshot in `data/asset_backups/`.
3.  Overwrite the database:
    ```bash
    cp data/asset_backups/kuma_db_before_import_XXXX.db data/kuma.db
    ```
4.  Restart the application:
    ```bash
    pm2 start xnet-ems
    ```

---

## 6. Operations & Troubleshooting

### 6.1 Real-Time WebSocket Protection
To protect the browser during severe outages, X-NET EMS uses three protection strategies:
*   **WSMessageGuard**: Drops delayed or out-of-order packets. If `_seq` is less than the client's current processing buffer, the packet is discarded.
*   **WSQueueMonitor**: Limits the UI rendering rate during packet storms, smoothing out state updates to prevent browser freeze.
*   **ReconnectRecoveryManager**: After a network disconnection, instead of requesting incremental updates, the manager flushes the local state and fetches a fresh snapshot to reconstruct the GIS board cleanly.

### 6.2 Troubleshooting Checklist

| Issue | Potential Cause | Remedy |
|---|---|---|
| A device does not update on the map. | The asset lifecycle is in `Staging` or `Maintenance`. | Ensure the asset state is set to `Deployed`. Refresh browser to force a state rehydration. |
| The barcode scanner drops characters. | The scanner's character delay is too low. | Adjust scanner settings to increase input delay or use the system's built-in input buffer. |
| CSV import fails with "Primary Key Conflict". | The MAC address already exists in the system database. | Search the MAC in the inventory search panel and remove or modify the conflicting entry. |
| The map causes high CPU load or crashes. | Hardware acceleration is disabled in the browser. | Enable "Use hardware acceleration when available" in browser settings. Avoid rendering >8000 nodes on legacy hardware. |

---

## 7. System Deployment & Environment Configuration

X-NET EMS uses a 4-layer decoupled control flow. Production environments should run behind Nginx with PM2 process monitoring.

### 7.1 PM2 Process Management
To ensure 24/7 background operation and automated crash recovery:
```bash
# Install PM2 globally
sudo npm install -g pm2

# Start the Node.js server
pm2 start server/server.js --name xnet-ems

# Save configurations to restore on reboot
pm2 save
pm2 startup
```

### 7.2 Nginx HTTPS & WSS Proxy Rules
To guarantee secure WebSocket connections (`wss://`), use this Nginx proxy setup:

```nginx
server {
    listen 443 ssl http2;
    server_name ems.example.com;

    ssl_certificate /path/to/cert.pem;
    ssl_certificate_key /path/to/key.pem;

    location / {
        # Forward to default EMS port 3001
        proxy_pass http://127.0.0.1:3001;
        proxy_http_version 1.1;
        
        # Upgrade header for WSS connections
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        
        # Keep-Alive and Client IPs
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    }
}
```

### 7.3 Deployment Profiles
Configure performance limits in `src/realtime-state/SystemConfigManager.js`:
1.  `local-dev`: Development mode with logging and slower poll rates.
2.  `small-office`: Suited for small intranets (under 500 devices).
3.  `production-lite`: Optimized for mid-size networks (up to 2000 devices).
4.  `production-heavy` (Default): High-performance setup enabling viewport culling, RBush search, and WS Guards for 5000+ monitors.

---

*Custodian: Gong Wanming*  
*X-NET EMS Platform Assurance Department*
