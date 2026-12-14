/**
 * api-discovery-router.js
 * ============================================================
 * X-NET EMS — ONU Auto-Discovery HTTP Receiver Router
 *
 * Endpoint:
 *   POST /api/xnet/discovery/report
 *
 * Authentication:
 *   Shared secret via header `X-EMS-Secret: <secret>` or `Authorization: Bearer <secret>`.
 *   Secret is read from `process.env.XNET_DISCOVERY_SECRET` (preferred) or DB setting `xnetDiscoverySecret`.
 */

const express = require("express");
const { R } = require("redbean-node");
const { log } = require("../../src/util");
const { UptimeKumaServer } = require("../uptime-kuma-server");
const DiscoveryService = require("../services/DiscoveryService");
const MonitoringOverviewService = require("../services/MonitoringOverviewService");
const EmployeeAuthService = require("../services/EmployeeAuthService");

const router = express.Router();

// Lightweight per-IP rate limiter for discovery reports (60 req / min, ample for multi-batch 30s routers)
const discoveryRateBuckets = new Map();
function discoveryRateLimit(req, res, next) {
    const ip = req.ip || req.socket?.remoteAddress || "unknown";
    const now = Date.now();
    const windowMs = 60 * 1000;
    const maxReqs = 60;
    let bucket = discoveryRateBuckets.get(ip);
    if (!bucket || now - bucket.start > windowMs) {
        bucket = { start: now, count: 0 };
        discoveryRateBuckets.set(ip, bucket);
        if (discoveryRateBuckets.size > 500) {
            for (const [k, b] of discoveryRateBuckets) {
                if (now - b.start > windowMs) discoveryRateBuckets.delete(k);
            }
        }
    }
    bucket.count += 1;
    if (bucket.count > maxReqs) {
        return res.status(429).json({ ok: false, msg: "Too many discovery reports, please slow down." });
    }
    next();
}

/**
 * Extract shared secret from request headers.
 * @param {import("express").Request} req
 * @returns {string|null}
 */
function extractSecretFromRequest(req) {
    const headerSecret = req.headers["x-ems-secret"];
    if (typeof headerSecret === "string" && headerSecret.trim()) {
        return headerSecret.trim();
    }
    const authHeader = req.headers.authorization;
    if (typeof authHeader === "string" && authHeader.startsWith("Bearer ")) {
        return authHeader.substring(7).trim();
    }
    return null;
}

router.post("/api/xnet/discovery/report", discoveryRateLimit, express.json({ limit: "2mb" }), async (req, res) => {
    try {
        const providedSecret = extractSecretFromRequest(req);
        const auth = await DiscoveryService.verifySecret(providedSecret);
        if (!auth.ok) {
            return res.status(auth.status).json({ ok: false, msg: auth.msg });
        }

        const server = UptimeKumaServer.instance;
        const result = await DiscoveryService.ingestReport(req.body, req.ip || null, {
            io: server?.io || null,
            server: server || null,
        });

        // Notify authenticated online UI clients with strict regional isolation
        try {
            if (server && server.io) {
                const ownerUserId = await EmployeeAuthService.getPrimaryOwnerUserId();
                const hasMonitorListChanges = Boolean(
                    result.convertedMonitors > 0 ||
                    (result.pppoe && (
                        result.pppoe.created > 0 ||
                        result.pppoe.updated > 0 ||
                        result.pppoe.markedOffline > 0
                    ))
                );
                const discoveryEvent = {
                    region: result.region,
                    matched: result.matched,
                    newDevices: result.newDevices,
                    autoCreated: result.autoCreated || 0,
                    macChanged: result.macChanged,
                    heartbeatsUpdated: result.heartbeatsUpdated || 0,
                    pppoe: null,
                };
                const adminOverview = await MonitoringOverviewService.getOverview().catch(() => null);
                const fullMonitorList = (hasMonitorListChanges && typeof server.getMonitorJSONList === "function")
                    ? await server.getMonitorJSONList(ownerUserId)
                    : null;

                // 1) Admin room (ownerUserId) receives full unfiltered updates
                server.io.to(ownerUserId).emit("inventoryDiscoveryUpdated", discoveryEvent);
                if (adminOverview) {
                    server.io.to(ownerUserId).emit("xnetMonitoringOverview", adminOverview);
                }
                if (fullMonitorList) {
                    server.io.to(ownerUserId).emit("monitorList", fullMonitorList);
                }

                // 2) Connected scoped employee sockets receive strictly region-filtered updates
                if (server.io.sockets && server.io.sockets.sockets) {
                    for (const s of server.io.sockets.sockets.values()) {
                        if (!s || !s.actorRole || s.actorRole === "admin") continue;
                        if (!EmployeeAuthService.isRegionAllowed(s, result.region)) continue;
                        s.emit("inventoryDiscoveryUpdated", discoveryEvent);
                        const empOverview = await MonitoringOverviewService.getOverview({
                            allowedRegions: s.allowedRegions || [],
                        }).catch(() => null);
                        if (empOverview) {
                            s.emit("xnetMonitoringOverview", empOverview);
                        }
                        if (fullMonitorList) {
                            s.emit("monitorList", EmployeeAuthService.filterMonitorListForActor(fullMonitorList, s));
                        }
                    }
                }
            }
        } catch (notifyErr) {
            log.debug("discovery", `Socket notify skipped: ${notifyErr.message}`);
        }

        return res.json({ ok: true, data: result });
    } catch (e) {
        log.error("discovery", `Discovery report error: ${e.message}`);
        const statusCode = /Invalid|Payload|Too many/i.test(e.message) ? 400 : 500;
        return res.status(statusCode).json({ ok: false, msg: e.message });
    }
});

module.exports = router;
