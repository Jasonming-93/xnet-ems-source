const { R } = require("redbean-node");
const { log } = require("../../src/util");
const InventoryAssetService = require("../services/InventoryAssetService");
const DiscoveryService = require("../services/DiscoveryService");
const StatusPageService = require("../services/StatusPageService");
const GISService = require("../services/GISService");
const TestDataService = require("../services/TestDataService");
const MonitoringOverviewService = require("../services/MonitoringOverviewService");
const RegionalMikrotikService = require("../services/RegionalMikrotikService");
const LifecycleOrchestrator = require("../core/LifecycleOrchestrator");
const StatusPage = require("../model/status_page");
const { sendHeartbeatList } = require("../client");
const EmployeeAuthService = require("../services/EmployeeAuthService");
const EmployeeAuditService = require("../services/EmployeeAuditService");
const KmlImportService = require("../services/KmlImportService");

/**
 * Inventory Socket Handler (Phase 2)
 * Read-only queries + create / bind / unbind / lifecycle mutations
 */
function inventorySocketHandler(socket, server, io, { checkLogin, startMonitor } = {}) {

    const emitMonitoringOverview = async () => {
        try {
            if (!io || !socket.userID) {
                return;
            }
            const overview = await MonitoringOverviewService.getOverview();
            io.to(socket.userID).emit("xnetMonitoringOverview", overview);
        } catch (e) {
            log.debug("inventory", `Monitoring overview broadcast skipped: ${e.message}`);
        }
    };

    // ── MONITORING OVERVIEW (undeployed count + stale regions) ──────────────
    socket.on("getMonitoringOverview", async (callback) => {
        const respond = typeof callback === "function" ? callback : () => {};
        try {
            checkLogin(socket);
            const overview = await MonitoringOverviewService.getOverview();
            const actor = EmployeeAuthService.getActorContext(socket);
            if (actor.role !== "admin" && overview) {
                if (Array.isArray(overview.staleRegions)) {
                    overview.staleRegions = overview.staleRegions.filter((r) =>
                        EmployeeAuthService.isRegionAllowed(socket, r?.region)
                    );
                }
                if (Array.isArray(overview.regions)) {
                    overview.regions = overview.regions.filter((r) =>
                        EmployeeAuthService.isRegionAllowed(socket, r?.region)
                    );
                }
                if (overview.undeployedByRegion && typeof overview.undeployedByRegion === "object") {
                    const filteredByRegion = {};
                    let totalUndeployed = 0;
                    for (const [reg, cnt] of Object.entries(overview.undeployedByRegion)) {
                        if (EmployeeAuthService.isRegionAllowed(socket, reg)) {
                            filteredByRegion[reg] = cnt;
                            totalUndeployed += Number(cnt) || 0;
                        }
                    }
                    overview.undeployedByRegion = filteredByRegion;
                    overview.undeployedCount = totalUndeployed;
                }
            }
            respond({ ok: true, data: overview });
        } catch (e) {
            log.error("inventory", e);
            respond({ ok: false, msg: e.message });
        }
    });

    // ── READ ────────────────────────────────────────────────────────────────
    socket.on("listInventoryAssets", async (filters, callback) => {
        try {
            checkLogin(socket);
            const rawList = (await InventoryAssetService.listAssets(filters || {})).filter(
                (a) => a.device_type !== "pppoe_customer"
            );
            const list = EmployeeAuthService.filterInventoryAssetsForActor(rawList, socket);
            let deployed = 0, inventory = 0, maintenance = 0, retired = 0;
            for (const a of list) {
                if (a.lifecycle_state === "deployed") deployed++;
                else if (a.lifecycle_state === "maintenance") maintenance++;
                else if (a.lifecycle_state === "retired") retired++;
                else inventory++;
            }
            callback({ ok: true, data: list, summary: { total: list.length, deployed, inventory, maintenance, retired } });
        } catch (e) {
            log.error("inventory", e);
            callback({ ok: false, msg: e.message });
        }
    });

    socket.on("getInventoryAsset", async (id, callback) => {
        try {
            checkLogin(socket);
            const asset = await InventoryAssetService.getAsset(id);
            if (!asset) return callback({ ok: false, msg: "Asset not found" });
            EmployeeAuthService.assertRegionAllowed(socket, EmployeeAuthService.extractAssetRegion(asset));
            callback({ ok: true, data: asset });
        } catch (e) {
            log.error("inventory", e);
            callback({ ok: false, msg: e.message });
        }
    });

    // ── GET BY MONITOR ID (used by Details.vue to show linked asset) ─────────
    socket.on("getInventoryAssetByMonitorId", async (monitorId, callback) => {
        try {
            checkLogin(socket);
            if (!monitorId) return callback({ ok: false, msg: "monitorId required" });
            const asset = await InventoryAssetService.getAssetByMonitorId(monitorId);
            if (!asset) return callback({ ok: false, data: null });
            EmployeeAuthService.assertRegionAllowed(socket, EmployeeAuthService.extractAssetRegion(asset));
            callback({ ok: true, data: asset });
        } catch (e) {
            log.error("inventory", e);
            callback({ ok: false, msg: e.message });
        }
    });

    // ── CREATE ───────────────────────────────────────────────────────────────
    socket.on("createInventoryAsset", async (data, callback) => {
        try {
            checkLogin(socket);
            EmployeeAuthService.assertCanWrite(socket);
            EmployeeAuthService.assertRegionAllowed(socket, EmployeeAuthService.extractAssetRegion(data));
            const actorLabel = socket.actorUsername || String(socket.userID);
            const bean = await InventoryAssetService.createAsset(data, actorLabel);
            const createdRegion = EmployeeAuthService.extractAssetRegion(bean.export ? bean.export(false) : bean) || EmployeeAuthService.extractAssetRegion(data);
            await EmployeeAuditService.record({
                actor: socket,
                action: "inventory.create",
                targetType: "inventory_asset",
                targetId: bean.id,
                region: createdRegion || null,
                summary: `Created asset ${bean.asset_code || bean.mac_address || bean.id}`,
                after: { id: bean.id, asset_code: bean.asset_code, warehouse_location: bean.warehouse_location, mac_address: bean.mac_address },
            });
            if (bean.device_type !== "pppoe_customer" && bean.mac_address && bean.serial_number) {
                const syncedIds = await InventoryAssetService.getMatchingPppoeMonitorIdsByMac(bean.mac_address);
                for (const mId of syncedIds) {
                    try {
                        await server.sendUpdateMonitorIntoList(socket, mId);
                    } catch { /* ignore */ }
                }
            }
            callback({ ok: true, id: bean.id, msg: "Asset created" });
            emitMonitoringOverview();
        } catch (e) {
            log.error("inventory", e);
            callback({ ok: false, msg: e.message });
        }
    });

    // ── UPDATE ──────────────────────────────────────────────────────────────
    socket.on("updateInventoryAsset", async (data, callback) => {
        try {
            checkLogin(socket);
            EmployeeAuthService.assertCanWrite(socket);
            if (!data?.id) return callback({ ok: false, msg: "id is required" });
            const existing = await InventoryAssetService.getAsset(data.id);
            if (!existing) return callback({ ok: false, msg: "Asset not found" });
            const existingRegion = EmployeeAuthService.extractAssetRegion(existing);
            EmployeeAuthService.assertRegionAllowed(socket, existingRegion);
            if (
                data.warehouse_location !== undefined ||
                data.region !== undefined ||
                data.site_name !== undefined ||
                data.custom_json !== undefined
            ) {
                const candidateRegion = EmployeeAuthService.extractAssetRegion({
                    ...existing,
                    ...data,
                });
                EmployeeAuthService.assertRegionAllowed(socket, candidateRegion);
            }
            const actorLabel = socket.actorUsername || String(socket.userID);
            const bean = await InventoryAssetService.updateAsset(data.id, data, actorLabel);
            const updatedRegion = EmployeeAuthService.extractAssetRegion(bean.export ? bean.export(false) : bean) || existingRegion;
            await EmployeeAuditService.record({
                actor: socket,
                action: "inventory.update",
                targetType: "inventory_asset",
                targetId: bean.id,
                region: updatedRegion || null,
                summary: `Updated asset ${bean.asset_code || bean.mac_address || bean.id}`,
                before: { asset_code: existing.asset_code, warehouse_location: existing.warehouse_location, latitude: existing.latitude, longitude: existing.longitude },
                after: { asset_code: bean.asset_code, warehouse_location: bean.warehouse_location, latitude: bean.latitude, longitude: bean.longitude },
            });
            if (bean.lifecycle_state === "deployed" && bean.current_monitor_id) {
                try {
                    const spRes = await StatusPageService.syncDeployedMonitorToDefaultStatusPage(bean.current_monitor_id);
                    if (spRes.createdStatusPage) {
                        await StatusPage.sendStatusPageList(io, socket);
                    }
                } catch (spErr) {
                    log.warn("inventory", `Status page sync on asset update failed: ${spErr.message}`);
                }

                // Sync updated asset coordinates to its linked monitor_assets record and live map
                if (data.latitude !== undefined || data.longitude !== undefined) {
                    try {
                        const lat = bean.latitude;
                        const lng = bean.longitude;
                        if (lat !== null && lat !== undefined && lng !== null && lng !== undefined) {
                            const coords = await GISService.updateCoords(bean.current_monitor_id, socket.userID, lat, lng);
                            io.to(socket.userID).emit("monitorPositionDelta", {
                                monitorID: String(bean.current_monitor_id),
                                lat: coords.lat,
                                lng: coords.lng,
                            });
                            await server.sendUpdateMonitorIntoList(socket, bean.current_monitor_id);
                        } else if ((lat === null || lat === undefined) && (lng === null || lng === undefined)) {
                            await GISService.clearCoords(bean.current_monitor_id, socket.userID);
                            await server.sendUpdateMonitorIntoList(socket, bean.current_monitor_id);
                        }
                    } catch (geoErr) {
                        log.warn("inventory", `Geo coordinate sync on asset update failed: ${geoErr.message}`);
                    }
                }
                // Refresh monitor payload in client list (keeps synced region tags / coordinates / SN fresh)
                try {
                    await server.sendUpdateMonitorIntoList(socket, bean.current_monitor_id);
                } catch { /* ignore */ }
            }
            if (bean.device_type !== "pppoe_customer" && bean.mac_address && bean.serial_number) {
                const syncedIds = await InventoryAssetService.getMatchingPppoeMonitorIdsByMac(bean.mac_address);
                for (const mId of syncedIds) {
                    try {
                        await server.sendUpdateMonitorIntoList(socket, mId);
                    } catch { /* ignore */ }
                }
            }
            callback({ ok: true, id: bean.id });
            emitMonitoringOverview();
        } catch (e) {
            log.error("inventory", e);
            callback({ ok: false, msg: e.message });
        }
    });
    // ── DELETE ──────────────────────────────────────────────────────────────
    socket.on("deleteInventoryAsset", async (id, callback) => {
        try {
            checkLogin(socket);
            EmployeeAuthService.assertAdmin(socket);
            if (!id) return callback({ ok: false, msg: "id is required" });

            const asset = await R.findOne("inventory_assets", " id = ? ", [id]);
            const monitorID = asset?.current_monitor_id;

            await InventoryAssetService.deleteAsset(id, socket.actorUsername || String(socket.userID));

            await EmployeeAuditService.record({
                actor: socket,
                action: "inventory.delete",
                targetType: "inventory_asset",
                targetId: id,
                region: asset?.region || asset?.site_name || null,
                summary: `Deleted asset ${asset?.name || asset?.management_ip || id}`,
                before: asset ? { id: asset.id, name: asset.name, region: asset.region, management_ip: asset.management_ip } : null,
            });

            if (monitorID) {
                try {
                    await StatusPageService.removeMonitorFromDefaultStatusPage(monitorID);
                } catch (spErr) {
                    log.warn("inventory", `Status page cleanup on asset delete failed: ${spErr.message}`);
                }
                await server.sendDeleteMonitorFromList(socket, monitorID);
            }

            callback({ ok: true });
            emitMonitoringOverview();
        } catch (e) {
            log.error("inventory", e);
            callback({ ok: false, msg: e.message });
        }
    });

    // ── BIND (link monitor to inventory) ────────────────────────────────────
    socket.on("bindInventoryAsset", async (data, callback) => {
        try {
            checkLogin(socket);
            EmployeeAuthService.assertCanWrite(socket);
            const { id, monitor_id } = data || {};
            if (!id || !monitor_id) return callback({ ok: false, msg: "id and monitor_id are required" });

            const asset = await R.findOne("inventory_assets", " id = ? ", [id]);
            if (!asset) return callback({ ok: false, msg: "Asset not found" });
            const bindRegion = EmployeeAuthService.extractAssetRegion(asset);
            EmployeeAuthService.assertRegionAllowed(socket, bindRegion);
            await EmployeeAuthService.assertMonitorRegionAllowed(socket, monitor_id);
            const oldMonitorId = asset?.current_monitor_id;

            const boundBean = await InventoryAssetService.bindMonitor(id, monitor_id, socket.actorUsername || String(socket.userID));
            await EmployeeAuditService.record({
                actor: socket,
                action: "inventory.bind",
                targetType: "inventory_asset",
                targetId: id,
                region: bindRegion || null,
                summary: `Bound asset #${id} to monitor #${monitor_id}`,
                after: { assetId: id, monitorId: monitor_id },
            });

            // Backfill monitor coordinates from asset if monitor_assets has no coordinates yet
            if (
                boundBean.latitude !== null && boundBean.latitude !== undefined &&
                boundBean.longitude !== null && boundBean.longitude !== undefined
            ) {
                try {
                    const existingMonitorCoords = await R.getRow(
                        "SELECT lat, lng FROM monitor_assets WHERE monitor_id = ?",
                        [monitor_id]
                    );
                    if (!existingMonitorCoords || (existingMonitorCoords.lat == null && existingMonitorCoords.lng == null)) {
                        await GISService.updateCoords(monitor_id, socket.userID, boundBean.latitude, boundBean.longitude);
                    }
                } catch (geoErr) {
                    log.warn("inventory", `Geo coordinate backfill on bind failed: ${geoErr.message}`);
                }
            }

            // Sync newly deployed monitor to default X-NET status page (grouped by asset region)
            try {
                if (oldMonitorId && Number(oldMonitorId) !== Number(monitor_id)) {
                    await StatusPageService.removeMonitorFromDefaultStatusPage(oldMonitorId);
                }
                const spRes = await StatusPageService.syncDeployedMonitorToDefaultStatusPage(monitor_id);
                if (spRes.createdStatusPage) {
                    await StatusPage.sendStatusPageList(io, socket);
                }
            } catch (spErr) {
                log.warn("inventory", `Status page sync on bind failed: ${spErr.message}`);
            }

            // Notify client: the monitor is now bound to a deployed asset, so it is visible.
            await server.sendUpdateMonitorIntoList(socket, monitor_id);
            if (oldMonitorId && oldMonitorId !== monitor_id) {
                // The old monitor is now unbound, so it has no linked asset and is visible.
                await server.sendUpdateMonitorIntoList(socket, oldMonitorId);
            }

            callback({ ok: true, msg: "Asset bound to monitor" });
            emitMonitoringOverview();
        } catch (e) {
            log.error("inventory", e);
            callback({ ok: false, msg: e.message });
        }
    });

    // ── UNBIND (unlinks asset and removes linked monitor & status page entry; keeps asset undeployed) ──
    socket.on("unbindInventoryAsset", async (data, callback) => {
        try {
            checkLogin(socket);
            EmployeeAuthService.assertAdmin(socket);
            const { id } = data || {};
            if (!id) return callback({ ok: false, msg: "id is required" });

            const asset = await R.findOne("inventory_assets", " id = ? ", [id]);
            const monitorID = asset?.current_monitor_id;

            await InventoryAssetService.unbindMonitor(id, socket.actorUsername || String(socket.userID));
            await EmployeeAuditService.record({
                actor: socket,
                action: "inventory.unbind",
                targetType: "inventory_asset",
                targetId: id,
                region: asset?.region || asset?.site_name || null,
                summary: `Unbound asset #${id} (deleted monitor #${monitorID || "none"})`,
                before: { assetId: id, monitorId: monitorID || null },
            });

            if (monitorID) {
                let deletedChildren = [];
                try {
                    const delRes = await LifecycleOrchestrator.deleteMonitorOrchestrated(
                        monitorID,
                        socket.userID,
                        { deleteChildren: false, io, socket }
                    );
                    deletedChildren = delRes?.deletedChildren || [];
                } catch (delErr) {
                    log.warn("inventory", `Monitor delete on unbind warning for monitor ${monitorID}: ${delErr.message}`);
                    try {
                        await StatusPageService.removeMonitorFromDefaultStatusPage(monitorID);
                    } catch (spErr) {
                        log.warn("inventory", `Status page cleanup on unbind failed: ${spErr.message}`);
                    }
                }
                for (const childId of deletedChildren) {
                    await server.sendDeleteMonitorFromList(socket, childId);
                }
                await server.sendDeleteMonitorFromList(socket, monitorID);
            }

            callback({
                ok: true,
                deletedMonitorId: monitorID || null,
                msg: "Asset unbound and monitor deleted. Asset kept in inventory.",
            });
            emitMonitoringOverview();
        } catch (e) {
            log.error("inventory", e);
            callback({ ok: false, msg: e.message });
        }
    });

    // ── LIFECYCLE CHANGE ─────────────────────────────────────────────────────
    socket.on("changeInventoryLifecycle", async (data, callback) => {
        try {
            checkLogin(socket);
            EmployeeAuthService.assertCanWrite(socket);
            const { id, lifecycle_state } = data || {};
            if (!id || !lifecycle_state) return callback({ ok: false, msg: "id and lifecycle_state are required" });

            const asset = await R.findOne("inventory_assets", " id = ? ", [id]);
            if (!asset) return callback({ ok: false, msg: "Asset not found" });
            const lifeRegion = EmployeeAuthService.extractAssetRegion(asset);
            EmployeeAuthService.assertRegionAllowed(socket, lifeRegion);
            const monitorID = asset?.current_monitor_id;

            await InventoryAssetService.changeLifecycle(id, lifecycle_state, socket.actorUsername || String(socket.userID));
            await EmployeeAuditService.record({
                actor: socket,
                action: "inventory.lifecycle",
                targetType: "inventory_asset",
                targetId: id,
                region: lifeRegion || null,
                summary: `Changed asset #${id} lifecycle to ${lifecycle_state}`,
                before: { lifecycle_state: asset.lifecycle_state },
                after: { lifecycle_state },
            });

            if (monitorID) {
                if (lifecycle_state === "deployed") {
                    try {
                        const spRes = await StatusPageService.syncDeployedMonitorToDefaultStatusPage(monitorID);
                        if (spRes.createdStatusPage) {
                            await StatusPage.sendStatusPageList(io, socket);
                        }
                    } catch (spErr) {
                        log.warn("inventory", `Status page sync on lifecycle deployed failed: ${spErr.message}`);
                    }
                    await server.sendUpdateMonitorIntoList(socket, monitorID);
                } else {
                    try {
                        await StatusPageService.removeMonitorFromDefaultStatusPage(monitorID);
                    } catch (spErr) {
                        log.warn("inventory", `Status page cleanup on lifecycle '${lifecycle_state}' failed: ${spErr.message}`);
                    }
                    // It is no longer deployed, so it becomes invisible.
                    await server.sendDeleteMonitorFromList(socket, monitorID);
                }
            }

            callback({ ok: true, msg: `Lifecycle changed to '${lifecycle_state}'` });
            emitMonitoringOverview();
        } catch (e) {
            log.error("inventory", e);
            callback({ ok: false, msg: e.message });
        }
    });

    // ── BULK CSV IMPORT (Admin-Only; Dry-Run & Execute, docs/USER_MANUAL.md §5.1) ──
    socket.on("importInventoryAssetsCsv", async (payload, callback) => {
        const respond = typeof callback === "function" ? callback : () => {};
        try {
            checkLogin(socket);
            EmployeeAuthService.assertAdmin(socket);
            const csvText = payload?.csvText;
            const dryRun = payload?.dryRun !== undefined ? Boolean(payload.dryRun) : true;

            if (typeof csvText !== "string" || !csvText.trim()) {
                return respond({ ok: false, msg: "csvText is required" });
            }

            const result = await InventoryAssetService.importFromCsv(csvText, {
                dryRun,
                operator: socket.actorUsername || String(socket.userID),
                ip: socket.handshake?.address || null,
            });
            if (!dryRun) {
                await EmployeeAuditService.record({
                    actor: socket,
                    action: "inventory.csv_import",
                    targetType: "inventory_asset",
                    summary: `CSV bulk import: created=${result.created || 0}, skipped=${result.skipped || 0}`,
                    after: { created: result.created || 0, skipped: result.skipped || 0, errors: (result.errors || []).length },
                });
            }
            respond({ ok: true, data: result });
            if (!dryRun) {
                emitMonitoringOverview();
            }
        } catch (e) {
            log.error("inventory", e);
            respond({ ok: false, msg: e.message });
        }
    });

    // ── GOOGLE EARTH KML / KMZ IMPORT (Dry-Run & Execute, region-scoped) ────
    socket.on("importInventoryKml", async (payload, callback) => {
        const respond = typeof callback === "function" ? callback : () => {};
        try {
            checkLogin(socket);
            EmployeeAuthService.assertCanWrite(socket);
            const region = String(payload?.region || "").trim();
            if (!region) {
                return respond({ ok: false, msg: "Target region is required." });
            }
            EmployeeAuthService.assertRegionAllowed(socket, region);
            const dryRun = payload?.dryRun !== undefined ? Boolean(payload.dryRun) : true;

            const result = await KmlImportService.importKml({
                region,
                kmlText: payload?.kmlText,
                kmzBase64: payload?.kmzBase64,
                dryRun,
                userId: socket.userID,
                operator: socket.actorUsername || String(socket.userID),
                ip: socket.handshake?.address || null,
            });

            if (!dryRun) {
                for (const mId of (result.updatedMonitorIds || [])) {
                    try {
                        await server.sendUpdateMonitorIntoList(socket, mId);
                    } catch { /* ignore */ }
                }
                await EmployeeAuditService.record({
                    actor: socket,
                    action: "inventory.kml_import",
                    targetType: "inventory_asset",
                    region,
                    summary: `KML/KMZ import (${region}): created=${result.created}, updated=${result.updated}, errors=${result.errors}`,
                    after: { region, created: result.created, updated: result.updated, errors: result.errors },
                });
                emitMonitoringOverview();
            }

            respond({ ok: true, data: result });
        } catch (e) {
            log.error("inventory", e);
            respond({ ok: false, msg: e.message });
        }
    });

    // ── ONU AUTO-DISCOVERY REVIEW & SECRET CONFIG ────────────────────────────
    socket.on("listDiscoveredAssets", async (filters, callback) => {
        const respond = typeof callback === "function" ? callback : () => {};
        try {
            checkLogin(socket);
            const result = await DiscoveryService.listDiscoveries(filters || {});
            const actor = EmployeeAuthService.getActorContext(socket);
            if (actor.role !== "admin") {
                const filtered = (result.data || []).filter((d) =>
                    EmployeeAuthService.isRegionAllowed(socket, d.region)
                );
                let pending = 0, conflict = 0, confirmed = 0, ignored = 0;
                for (const d of filtered) {
                    if (d.status === "pending") pending++;
                    else if (d.status === "conflict") conflict++;
                    else if (d.status === "confirmed") confirmed++;
                    else if (d.status === "ignored") ignored++;
                }
                return respond({
                    ok: true,
                    data: filtered,
                    summary: { total: filtered.length, pending, conflict, confirmed, ignored },
                });
            }
            respond({ ok: true, data: result.data, summary: result.summary });
        } catch (e) {
            log.error("discovery", e);
            respond({ ok: false, msg: e.message });
        }
    });

    socket.on("confirmDiscoveredAsset", async (payload, callback) => {
        const respond = typeof callback === "function" ? callback : () => {};
        try {
            checkLogin(socket);
            EmployeeAuthService.assertCanWrite(socket);
            const id = payload?.id;
            if (!id) {
                return respond({ ok: false, msg: "id is required" });
            }
            const disc = await R.findOne("discovered_assets", " id = ? ", [id]);
            if (!disc) {
                return respond({ ok: false, msg: "Discovery record not found" });
            }
            EmployeeAuthService.assertRegionAllowed(socket, disc.region);
            const result = await DiscoveryService.confirmDiscovery(
                id,
                payload,
                socket.actorUsername || String(socket.userID),
                socket.handshake?.address || null
            );
            await EmployeeAuditService.record({
                actor: socket,
                action: "discovery.confirm",
                targetType: "discovered_asset",
                targetId: id,
                region: disc.region || null,
                summary: `Confirmed discovered ONU ${disc.ip || disc.mac_address || id}`,
                after: { id, ip: disc.ip, mac: disc.mac_address, region: disc.region },
            });
            respond({ ok: true, data: result });
            emitMonitoringOverview();
        } catch (e) {
            log.error("discovery", e);
            respond({ ok: false, msg: e.message });
        }
    });

    socket.on("ignoreDiscoveredAsset", async (id, callback) => {
        const respond = typeof callback === "function" ? callback : () => {};
        try {
            checkLogin(socket);
            EmployeeAuthService.assertCanWrite(socket);
            if (!id) {
                return respond({ ok: false, msg: "id is required" });
            }
            const disc = await R.findOne("discovered_assets", " id = ? ", [id]);
            if (!disc) {
                return respond({ ok: false, msg: "Discovery record not found" });
            }
            EmployeeAuthService.assertRegionAllowed(socket, disc.region);
            await DiscoveryService.ignoreDiscovery(id, socket.actorUsername || String(socket.userID));
            await EmployeeAuditService.record({
                actor: socket,
                action: "discovery.ignore",
                targetType: "discovered_asset",
                targetId: id,
                region: disc.region || null,
                summary: `Ignored discovered ONU ${disc.ip || disc.mac_address || id}`,
            });
            respond({ ok: true });
            emitMonitoringOverview();
        } catch (e) {
            log.error("discovery", e);
            respond({ ok: false, msg: e.message });
        }
    });

    socket.on("restoreDiscoveredAsset", async (id, callback) => {
        const respond = typeof callback === "function" ? callback : () => {};
        try {
            checkLogin(socket);
            EmployeeAuthService.assertCanWrite(socket);
            if (!id) {
                return respond({ ok: false, msg: "id is required" });
            }
            const disc = await R.findOne("discovered_assets", " id = ? ", [id]);
            if (!disc) {
                return respond({ ok: false, msg: "Discovery record not found" });
            }
            EmployeeAuthService.assertRegionAllowed(socket, disc.region);
            await DiscoveryService.restoreDiscovery(id, socket.actorUsername || String(socket.userID));
            await EmployeeAuditService.record({
                actor: socket,
                action: "discovery.restore",
                targetType: "discovered_asset",
                targetId: id,
                region: disc.region || null,
                summary: `Restored discovered ONU ${disc.ip || disc.mac_address || id}`,
            });
            respond({ ok: true });
            emitMonitoringOverview();
        } catch (e) {
            log.error("discovery", e);
            respond({ ok: false, msg: e.message });
        }
    });

    socket.on("getDiscoverySecretInfo", async (callback) => {
        const respond = typeof callback === "function" ? callback : () => {};
        try {
            checkLogin(socket);
            EmployeeAuthService.assertAdmin(socket);
            const info = await DiscoveryService.getClientSecretInfo();
            respond({ ok: true, data: info });
        } catch (e) {
            log.error("discovery", e);
            respond({ ok: false, msg: e.message });
        }
    });

    socket.on("rotateDiscoverySecret", async (callback) => {
        const respond = typeof callback === "function" ? callback : () => {};
        try {
            checkLogin(socket);
            EmployeeAuthService.assertAdmin(socket);
            const info = await DiscoveryService.rotateSecret();
            await EmployeeAuditService.record({
                actor: socket,
                action: "discovery.rotate_secret",
                targetType: "settings",
                summary: "Rotated discovery shared secret",
            });
            respond({ ok: true, data: info });
        } catch (e) {
            log.error("discovery", e);
            respond({ ok: false, msg: e.message });
        }
    });

    // ── ONE-CLICK TEST DATA GENERATE / CLEAR (TEST-DATA tag isolated) ───────
    socket.on("generateTestData", async (callback) => {
        const respond = typeof callback === "function" ? callback : () => {};
        try {
            checkLogin(socket);
            EmployeeAuthService.assertAdmin(socket);
            const result = await TestDataService.generateTestData(socket.userID, { startMonitor, io });
            await EmployeeAuditService.record({
                actor: socket,
                action: "testdata.generate",
                targetType: "system",
                summary: `Generated test data (${(result.monitorIds || []).length} monitors)`,
            });
            if (typeof server.sendMonitorList === "function") {
                await server.sendMonitorList(socket);
            } else {
                for (const mId of result.monitorIds) {
                    await server.sendUpdateMonitorIntoList(socket, mId);
                }
            }
            for (const mId of result.monitorIds) {
                try {
                    await sendHeartbeatList(socket, mId, true, false);
                } catch { /* ignore */ }
            }
            await StatusPage.sendStatusPageList(io, socket);
            respond({ ok: true, data: result });
            emitMonitoringOverview();
        } catch (e) {
            log.error("test-data", e);
            respond({ ok: false, msg: e.message });
        }
    });

    socket.on("clearTestData", async (callback) => {
        const respond = typeof callback === "function" ? callback : () => {};
        try {
            checkLogin(socket);
            EmployeeAuthService.assertAdmin(socket);
            const result = await TestDataService.clearTestData(socket.userID);
            await EmployeeAuditService.record({
                actor: socket,
                action: "testdata.clear",
                targetType: "system",
                summary: `Cleared test data (${(result.deletedMonitorIds || []).length} monitors)`,
            });
            if (typeof server.sendMonitorList === "function") {
                await server.sendMonitorList(socket);
            } else {
                for (const mId of result.deletedMonitorIds) {
                    await server.sendDeleteMonitorFromList(socket, mId);
                }
            }
            await StatusPage.sendStatusPageList(io, socket);
            respond({ ok: true, data: result });
            emitMonitoringOverview();
        } catch (e) {
            log.error("test-data", e);
            respond({ ok: false, msg: e.message });
        }
    });

    // ── REGIONAL MIKROTIK ROOTS (Scoped by region; WinBox/WebFig stripped for viewer) ──
    socket.on("listRegionalMikrotiks", async (callback) => {
        const respond = typeof callback === "function" ? callback : () => {};
        try {
            checkLogin(socket);
            const actor = EmployeeAuthService.getActorContext(socket);
            const { list, createdMonitorIds } = await RegionalMikrotikService.listRoots({
                ensureMonitorsForUserId: actor.isAdmin ? socket.userID : null,
            });
            for (const mId of createdMonitorIds) {
                try {
                    if (typeof server.sendUpdateMonitorIntoList === "function") {
                        await server.sendUpdateMonitorIntoList(socket, mId);
                    }
                    await sendHeartbeatList(socket, mId, true, false);
                } catch { /* ignore */ }
            }
            const scoped = EmployeeAuthService.filterMikrotikRootsForActor(list, socket);
            respond({ ok: true, data: scoped });
        } catch (e) {
            log.error("mikrotik", e);
            respond({ ok: false, msg: e.message });
        }
    });

    socket.on("saveRegionalMikrotik", async (payload, callback) => {
        const respond = typeof callback === "function" ? callback : () => {};
        try {
            checkLogin(socket);
            EmployeeAuthService.assertCanWrite(socket);
            if (payload?.id) {
                const existing = await R.findOne("regional_mikrotik_roots", " id = ? ", [payload.id]);
                if (existing) {
                    EmployeeAuthService.assertRegionAllowed(socket, existing.region);
                }
            }
            EmployeeAuthService.assertRegionAllowed(socket, payload?.region);
            const result = await RegionalMikrotikService.upsertRoot(payload || {}, socket.userID);
            await EmployeeAuditService.record({
                actor: socket,
                action: "mikrotik.save",
                targetType: "mikrotik_root",
                targetId: result.root?.id,
                region: result.root?.region || payload?.region || null,
                summary: `Saved MikroTik root ${result.root?.name || payload?.name || ""} (${result.root?.region || payload?.region || ""})`,
                after: result.root ? { id: result.root.id, name: result.root.name, region: result.root.region } : null,
            });
            if (result.monitorId) {
                try {
                    if (typeof server.sendUpdateMonitorIntoList === "function") {
                        await server.sendUpdateMonitorIntoList(socket, result.monitorId);
                    }
                    await sendHeartbeatList(socket, result.monitorId, true, false);
                } catch { /* ignore */ }
            }
            respond({ ok: true, data: result.root });
        } catch (e) {
            log.error("mikrotik", e);
            respond({ ok: false, msg: e.message });
        }
    });

    socket.on("deleteRegionalMikrotik", async (id, callback) => {
        const respond = typeof callback === "function" ? callback : () => {};
        try {
            checkLogin(socket);
            EmployeeAuthService.assertAdmin(socket);
            if (!id) {
                return respond({ ok: false, msg: "id is required" });
            }
            const existing = await R.findOne("regional_mikrotik_roots", " id = ? ", [id]);
            const result = await RegionalMikrotikService.deleteRoot(id);
            await EmployeeAuditService.record({
                actor: socket,
                action: "mikrotik.delete",
                targetType: "mikrotik_root",
                targetId: id,
                region: existing?.region || null,
                summary: `Deleted MikroTik root ${existing?.name || id}`,
            });
            if (result.deletedMonitorId && typeof server.sendDeleteMonitorFromList === "function") {
                try {
                    await server.sendDeleteMonitorFromList(socket, result.deletedMonitorId);
                } catch { /* ignore */ }
            }
            respond({ ok: true, data: result });
        } catch (e) {
            log.error("mikrotik", e);
            respond({ ok: false, msg: e.message });
        }
    });

    // ── METRICS ─────────────────────────────────────────────────────────────
    socket.on("getInventoryMetrics", async (callback) => {
        try {
            checkLogin(socket);
            const rawList = (await InventoryAssetService.listAssets({})).filter(
                (a) => a.device_type !== "pppoe_customer"
            );
            const list = EmployeeAuthService.filterInventoryAssetsForActor(rawList, socket);
            let deployed = 0, inventory = 0, maintenance = 0, retired = 0;
            for (const a of list) {
                if (a.lifecycle_state === "deployed") deployed++;
                else if (a.lifecycle_state === "maintenance") maintenance++;
                else if (a.lifecycle_state === "retired") retired++;
                else inventory++;
            }
            callback({ ok: true, data: { total: list.length, deployed, inventory, maintenance, retired } });
        } catch (e) {
            log.error("inventory", e);
            callback({ ok: false, msg: e.message });
        }
    });
}

module.exports = { inventorySocketHandler };
