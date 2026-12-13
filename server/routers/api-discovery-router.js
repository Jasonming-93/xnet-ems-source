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

const router = express.Router();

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

router.post("/api/xnet/discovery/report", express.json({ limit: "2mb" }), async (req, res) => {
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

        // Notify authenticated online UI clients so pending badge, monitor list & status page refresh automatically
        try {
            if (server && server.io) {
                const userIds = await R.getCol("SELECT id FROM user WHERE active = 1");
                const hasMonitorListChanges = Boolean(
                    result.convertedMonitors > 0 ||
                    (result.pppoe && (
                        result.pppoe.created > 0 ||
                        result.pppoe.updated > 0 ||
                        result.pppoe.markedOffline > 0
                    ))
                );
                const overview = await MonitoringOverviewService.getOverview().catch(() => null);
                for (const uid of userIds) {
                    server.io.to(uid).emit("inventoryDiscoveryUpdated", {
                        region: result.region,
                        matched: result.matched,
                        newDevices: result.newDevices,
                        autoCreated: result.autoCreated || 0,
                        macChanged: result.macChanged,
                        heartbeatsUpdated: result.heartbeatsUpdated || 0,
                        pppoe: result.pppoe ? {
                            online: result.pppoe.online,
                            created: result.pppoe.created,
                            updated: result.pppoe.updated,
                            markedOffline: result.pppoe.markedOffline,
                        } : null,
                    });
                    if (overview) {
                        server.io.to(uid).emit("xnetMonitoringOverview", overview);
                    }
                    if (hasMonitorListChanges && typeof server.getMonitorJSONList === "function") {
                        const list = await server.getMonitorJSONList(uid);
                        server.io.to(uid).emit("monitorList", list);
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
