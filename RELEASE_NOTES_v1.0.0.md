# RELEASE NOTES - X-NET EMS v1.0.0-enterprise

## Phase 1~6 总结 (Summary)
This release marks the culmination of six phases of comprehensive refactoring, transforming the platform from a standard network monitor into an **Enterprise GIS Asset Management Platform**.

### 核心亮点 (Key Highlights)
1. **GIS Incremental Rendering (增量渲染引擎)**
   - Abandoned naive Vue array reactivity for map markers in favor of `MarkerRegistry`.
   - Achieved **O(1)** update complexity. The system can now handle thousands of simultaneous coordinate and status updates without triggering CPU locks or browser crashes.

2. **Production Hardening (生产级加固)**
   - Injected **Strict Sequence Tracking** into the WebSocket payload (`_seq`, `_ts`).
   - Implemented `WSMessageGuard` to drop stale and out-of-order packets.
   - Introduced `WSQueueMonitor` to throttle event storms and prevent memory exhaustion.

3. **Asset Management (独立资产库)**
   - Formally uncoupled device metadata into the `device_assets` schema.
   - Provided bulk CSV import with `Dry-Run` validation.
   - Embedded a fully traceable **Audit System** (`asset_audit_log`) for regulatory compliance.

4. **Recovery System (自动灾备)**
   - Features a no-refresh **Crash Recovery Manager**.
   - Contains a robust `ReconnectRecoveryManager` that purges polluted deltas during network flickers and securely rehydrates the GIS state from a fresh snapshot.

5. **Deployment Profiles (规模预设)**
   - Choose from `local-dev`, `small-office`, `production-lite`, or `production-heavy` depending on infrastructure limits.

## Known Limitations
- The system heavily relies on `SQLite` locking mechanisms for single-node vertical scaling. Distributed deployments (multi-master) are not supported out-of-the-box in this release.
- Very deep zoom levels (Level 21+) might experience slight marker overlap artifacts on lower-end client browsers depending on GPU memory.

## Upgrade Notes
- Run `npm run build` directly. 
- Ensure `data/` folder retains its permissions. `UpgradeGuard` will automatically take a pre-migration snapshot.

## Rollback Guide
If the migration fails or an import corrupts the DB:
1. Stop the application: `pm2 stop xnet-ems`
2. Navigate to `data/snapshots/` or `data/asset_backups/` and locate the pre-migration snapshot.
3. Overwrite `data/kuma.db` with the snapshot.
4. Restart the application: `pm2 start xnet-ems`
