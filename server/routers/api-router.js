let express = require("express");
const {
    allowDevAllOrigin,
    allowAllOrigin,
    percentageToColor,
    filterAndJoin,
    sendHttpError,
} = require("../util-server");
const { R } = require("redbean-node");
const apicache = require("../modules/apicache");
const Monitor = require("../model/monitor");
const dayjs = require("dayjs");
const { UP, MAINTENANCE, DOWN, PENDING, flipStatus, log, badgeConstants } = require("../../src/util");
const StatusPage = require("../model/status_page");
const { UptimeKumaServer } = require("../uptime-kuma-server");
const { makeBadge } = require("badge-maker");
const { Prometheus } = require("../prometheus");
const Database = require("../database");
const { UptimeCalculator } = require("../uptime-calculator");
const { Settings } = require("../settings");
const { authenticateRequest } = require("./api-realtime-router");
const EmployeeAuthService = require("../services/EmployeeAuthService");
const EmployeeAuditService = require("../services/EmployeeAuditService");

const MAX_CABLE_PATH_POINTS = 200;

function validateCablePath(rawPath) {
    if (!Array.isArray(rawPath)) {
        return { ok: false, msg: "path must be an array" };
    }
    if (rawPath.length > MAX_CABLE_PATH_POINTS) {
        return { ok: false, msg: `path exceeds max ${MAX_CABLE_PATH_POINTS} points` };
    }
    const normalized = [];
    for (let i = 0; i < rawPath.length; i++) {
        const pt = rawPath[i];
        if (!Array.isArray(pt) || pt.length !== 2) {
            return { ok: false, msg: `Invalid path point at index ${i}` };
        }
        const lat = Number(pt[0]);
        const lng = Number(pt[1]);
        if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) {
            return { ok: false, msg: `Invalid coordinates at index ${i}` };
        }
        normalized.push([lat, lng]);
    }
    return { ok: true, path: normalized };
}

function createMapWriteRateLimiter({ maxRequests = 60, windowMs = 60 * 1000 } = {}) {
    const buckets = new Map();
    return function mapWriteRateLimit(req, res, next) {
        if (req.method === "OPTIONS") {
            return next();
        }
        const key = req.ip || req.socket?.remoteAddress || "unknown";
        const now = Date.now();
        let entry = buckets.get(key);
        if (!entry || now >= entry.resetAt) {
            entry = { count: 0, resetAt: now + windowMs };
            buckets.set(key, entry);
        }
        entry.count += 1;
        if (buckets.size > 2000) {
            for (const [k, v] of buckets.entries()) {
                if (now >= v.resetAt) buckets.delete(k);
            }
        }
        if (entry.count > maxRequests) {
            return res.status(429).json({ ok: false, msg: "Too many requests, please retry later." });
        }
        return next();
    };
}

const mapWriteRateLimit = createMapWriteRateLimiter({ maxRequests: 60, windowMs: 60 * 1000 });

let router = express.Router();

let cache = apicache.middleware;
const server = UptimeKumaServer.getInstance();
let io = server.io;

router.get("/api/system/health", async (request, response) => {
    allowDevAllOrigin(response);
    // Gather basic server metrics. Phase 6 Frontend metrics are logged locally, 
    // this endpoint ensures the backend HTTP service and DB are responsive.
    try {
        const testDb = await R.getCell("SELECT 1");
        response.json({
            ok: true,
            status: "Healthy",
            readiness: "Production Ready",
            db: testDb === 1 ? "Connected" : "Unknown",
            uptime: process.uptime(),
            timestamp: new Date().toISOString()
        });
    } catch (e) {
        response.status(500).json({
            ok: false,
            status: "Unhealthy",
            error: e.message
        });
    }
});

router.get("/api/entry-page", async (request, response) => {
    allowDevAllOrigin(response);

    let result = {};
    let hostname = request.hostname;
    if ((await Settings.get("trustProxy")) && request.headers["x-forwarded-host"]) {
        hostname = request.headers["x-forwarded-host"];
    }

    if (hostname in StatusPage.domainMappingList) {
        result.type = "statusPageMatchedDomain";
        result.statusPageSlug = StatusPage.domainMappingList[hostname];
    } else {
        result.type = "entryPage";
        result.entryPage = server.entryPage;
    }
    response.json(result);
});

// Per-IP rate limiter for /api/push/:pushToken (600 req/min, protects against brute-force/flood)
const pushRateBuckets = new Map();
function pushRateLimit(req, res, next) {
    const ip = req.ip || req.socket?.remoteAddress || "unknown";
    const now = Date.now();
    const windowMs = 60 * 1000;
    const maxReqs = 600;
    let bucket = pushRateBuckets.get(ip);
    if (!bucket || now - bucket.start > windowMs) {
        bucket = { start: now, count: 0 };
        pushRateBuckets.set(ip, bucket);
        if (pushRateBuckets.size > 1000) {
            for (const [k, b] of pushRateBuckets) {
                if (now - b.start > windowMs) pushRateBuckets.delete(k);
            }
        }
    }
    bucket.count += 1;
    if (bucket.count > maxReqs) {
        return res.status(429).json({ ok: false, msg: "Too many push requests." });
    }
    next();
}

router.all("/api/push/:pushToken", pushRateLimit, async (request, response) => {
    try {
        let pushToken = request.params.pushToken;
        let msg = request.query.msg || "OK";
        let ping = parseFloat(request.query.ping) || null;
        let statusString = request.query.status || "up";
        const statusFromParam = statusString === "up" ? UP : DOWN;

        // Validate ping value - max 100 billion ms (~3.17 years)
        // Fits safely in both BIGINT and FLOAT(20,2)
        const MAX_PING_MS = 100000000000;
        if (ping !== null && (ping < 0 || ping > MAX_PING_MS)) {
            throw new Error(`Invalid ping value. Must be between 0 and ${MAX_PING_MS} ms.`);
        }

        let monitor = await R.findOne("monitor", " push_token = ? AND active = 1 ", [pushToken]);

        if (!monitor) {
            throw new Error("Monitor not found or not active.");
        }

        const previousHeartbeat = await Monitor.getPreviousHeartbeat(monitor.id);

        let isFirstBeat = true;

        let bean = R.dispense("heartbeat");
        bean.time = R.isoDateTimeMillis(dayjs.utc());
        bean.monitor_id = monitor.id;
        bean.ping = ping;
        bean.msg = msg;
        bean.downCount = previousHeartbeat?.downCount || 0;

        if (previousHeartbeat) {
            isFirstBeat = false;
            bean.duration = dayjs(bean.time).diff(dayjs(previousHeartbeat.time), "second");
        }

        if (await Monitor.isUnderMaintenance(monitor.id)) {
            msg = "Monitor under maintenance";
            bean.status = MAINTENANCE;
        } else {
            determineStatus(statusFromParam, previousHeartbeat, monitor.maxretries, monitor.isUpsideDown(), bean);
        }

        // Calculate uptime
        let uptimeCalculator = await UptimeCalculator.getUptimeCalculator(monitor.id);
        let endTimeDayjs = await uptimeCalculator.update(bean.status, parseFloat(bean.ping));
        bean.end_time = R.isoDateTimeMillis(endTimeDayjs);

        log.debug("router", `/api/push/ called at ${dayjs().format("YYYY-MM-DD HH:mm:ss.SSS")}`);
        log.debug("router", "PreviousStatus: " + previousHeartbeat?.status);
        log.debug("router", "Current Status: " + bean.status);

        bean.important = Monitor.isImportantBeat(isFirstBeat, previousHeartbeat?.status, bean.status);

        if (Monitor.isImportantForNotification(isFirstBeat, previousHeartbeat?.status, bean.status)) {
            // Reset down count
            bean.downCount = 0;

            log.debug("monitor", `[${monitor.name}] sendNotification`);
            await Monitor.sendNotification(isFirstBeat, monitor, bean);
        } else {
            if (bean.status === DOWN && monitor.resendInterval > 0) {
                ++bean.downCount;
                if (bean.downCount >= monitor.resendInterval) {
                    // Send notification again, because we are still DOWN
                    log.debug(
                        "monitor",
                        `[${monitor.name}] sendNotification again: Down Count: ${bean.downCount} | Resend Interval: ${monitor.resendInterval}`
                    );
                    await Monitor.sendNotification(isFirstBeat, monitor, bean);

                    // Reset down count
                    bean.downCount = 0;
                }
            }
        }

        await R.store(bean);

        io.to(monitor.user_id).emit("heartbeat", bean.toJSON());

        Monitor.sendStats(io, monitor.id, monitor.user_id);

        try {
            new Prometheus(monitor, await monitor.getTags()).update(bean, undefined);
        } catch (e) {
            log.error("prometheus", "Please submit an issue to our GitHub repo. Prometheus update error: ", e.message);
        }

        response.json({
            ok: true,
        });
    } catch (e) {
        response.status(404).json({
            ok: false,
            msg: e.message,
        });
    }
});

router.get("/api/badge/:id/status", cache("5 minutes"), async (request, response) => {
    allowAllOrigin(response);

    const {
        label,
        upLabel = "Up",
        downLabel = "Down",
        pendingLabel = "Pending",
        maintenanceLabel = "Maintenance",
        upColor = badgeConstants.defaultUpColor,
        downColor = badgeConstants.defaultDownColor,
        pendingColor = badgeConstants.defaultPendingColor,
        maintenanceColor = badgeConstants.defaultMaintenanceColor,
        style = badgeConstants.defaultStyle,
        value, // for demo purpose only
    } = request.query;

    try {
        const requestedMonitorId = parseInt(request.params.id, 10);
        if (Number.isNaN(requestedMonitorId)) {
            throw new Error("Invalid monitor ID");
        }
        const overrideValue = value !== undefined ? parseInt(value) : undefined;
        const publicMonitor = await isMonitorPublic(requestedMonitorId);
        const badgeValues = { style };

        if (!publicMonitor) {
            // return a "N/A" badge in naColor (grey), if monitor is not public / not available / non exsitant

            badgeValues.message = "N/A";
            badgeValues.color = badgeConstants.naColor;
        } else {
            const heartbeat = await Monitor.getPreviousHeartbeat(requestedMonitorId);
            const state = overrideValue !== undefined ? overrideValue : heartbeat.status;

            if (label === undefined) {
                badgeValues.label = "Status";
            } else {
                badgeValues.label = label;
            }
            switch (state) {
                case DOWN:
                    badgeValues.color = downColor;
                    badgeValues.message = downLabel;
                    break;
                case UP:
                    badgeValues.color = upColor;
                    badgeValues.message = upLabel;
                    break;
                case PENDING:
                    badgeValues.color = pendingColor;
                    badgeValues.message = pendingLabel;
                    break;
                case MAINTENANCE:
                    badgeValues.color = maintenanceColor;
                    badgeValues.message = maintenanceLabel;
                    break;
                default:
                    badgeValues.color = badgeConstants.naColor;
                    badgeValues.message = "N/A";
            }
        }

        // build the svg based on given values
        const svg = makeBadge(badgeValues);

        response.type("image/svg+xml");
        response.send(svg);
    } catch (error) {
        sendHttpError(response, error.message);
    }
});

router.get("/api/badge/:id/uptime/:duration?", cache("5 minutes"), async (request, response) => {
    allowAllOrigin(response);

    const {
        label,
        labelPrefix,
        labelSuffix = badgeConstants.defaultUptimeLabelSuffix,
        prefix,
        suffix = badgeConstants.defaultUptimeValueSuffix,
        color,
        labelColor,
        style = badgeConstants.defaultStyle,
        value, // for demo purpose only
    } = request.query;

    try {
        const requestedMonitorId = parseInt(request.params.id, 10);
        if (Number.isNaN(requestedMonitorId)) {
            throw new Error("Invalid monitor ID");
        }
        // if no duration is given, set value to 24 (h)
        let requestedDuration = request.params.duration !== undefined ? request.params.duration : "24h";
        const overrideValue = value && parseFloat(value);

        if (/^[0-9]+$/.test(requestedDuration)) {
            requestedDuration = `${requestedDuration}h`;
        }

        const publicMonitor = await isMonitorPublic(requestedMonitorId);
        const badgeValues = { style };

        if (!publicMonitor) {
            // return a "N/A" badge in naColor (grey), if monitor is not public / not available / non existent
            badgeValues.message = "N/A";
            badgeValues.color = badgeConstants.naColor;
        } else {
            const uptimeCalculator = await UptimeCalculator.getUptimeCalculator(requestedMonitorId);
            const uptime = overrideValue ?? uptimeCalculator.getDataByDuration(requestedDuration).uptime;

            // limit the displayed uptime percentage to four (two, when displayed as percent) decimal digits
            const cleanUptime = (uptime * 100).toPrecision(4);

            // use a given, custom color or calculate one based on the uptime value
            badgeValues.color = color ?? percentageToColor(uptime);
            // use a given, custom labelColor or use the default badge label color (defined by badge-maker)
            badgeValues.labelColor = labelColor ?? "";
            // build a label string. If a custom label is given, override the default one (requestedDuration)
            badgeValues.label = filterAndJoin([
                labelPrefix,
                label ?? `Uptime (${requestedDuration.slice(0, -1)}${labelSuffix})`,
            ]);
            badgeValues.message = filterAndJoin([prefix, cleanUptime, suffix]);
        }

        // build the SVG based on given values
        const svg = makeBadge(badgeValues);

        response.type("image/svg+xml");
        response.send(svg);
    } catch (error) {
        sendHttpError(response, error.message);
    }
});

router.get("/api/badge/:id/ping/:duration?", cache("5 minutes"), async (request, response) => {
    allowAllOrigin(response);

    const {
        label,
        labelPrefix,
        labelSuffix = badgeConstants.defaultPingLabelSuffix,
        prefix,
        suffix = badgeConstants.defaultPingValueSuffix,
        color = badgeConstants.defaultPingColor,
        labelColor,
        style = badgeConstants.defaultStyle,
        value, // for demo purpose only
    } = request.query;

    try {
        const requestedMonitorId = parseInt(request.params.id, 10);
        if (Number.isNaN(requestedMonitorId)) {
            throw new Error("Invalid monitor ID");
        }

        // Default duration is 24 (h) if not defined in queryParam, limited to 720h (30d)
        let requestedDuration = request.params.duration !== undefined ? request.params.duration : "24h";
        const overrideValue = value && parseFloat(value);

        if (/^[0-9]+$/.test(requestedDuration)) {
            requestedDuration = `${requestedDuration}h`;
        }

        // Check if monitor is public
        const publicMonitor = await isMonitorPublic(requestedMonitorId);

        const uptimeCalculator = await UptimeCalculator.getUptimeCalculator(requestedMonitorId);
        const avgPing = uptimeCalculator.getDataByDuration(requestedDuration).avgPing;

        const badgeValues = { style };

        if (!publicMonitor) {
            // return a "N/A" badge in naColor (grey), if monitor is not public / not available / non exsitant

            badgeValues.message = "N/A";
            badgeValues.color = badgeConstants.naColor;
        } else {
            const avgPingValue = parseInt(overrideValue ?? avgPing);

            badgeValues.color = color;
            // use a given, custom labelColor or use the default badge label color (defined by badge-maker)
            badgeValues.labelColor = labelColor ?? "";
            // build a lable string. If a custom label is given, override the default one (requestedDuration)
            badgeValues.label = filterAndJoin([
                labelPrefix,
                label ?? `Avg. Ping (${requestedDuration.slice(0, -1)}${labelSuffix})`,
            ]);
            badgeValues.message = filterAndJoin([prefix, avgPingValue, suffix]);
        }

        // build the SVG based on given values
        const svg = makeBadge(badgeValues);

        response.type("image/svg+xml");
        response.send(svg);
    } catch (error) {
        sendHttpError(response, error.message);
    }
});

router.get("/api/badge/:id/avg-response/:duration?", cache("5 minutes"), async (request, response) => {
    allowAllOrigin(response);

    const {
        label,
        labelPrefix,
        labelSuffix,
        prefix,
        suffix = badgeConstants.defaultPingValueSuffix,
        color = badgeConstants.defaultPingColor,
        labelColor,
        style = badgeConstants.defaultStyle,
        value, // for demo purpose only
    } = request.query;

    try {
        const requestedMonitorId = parseInt(request.params.id, 10);
        if (Number.isNaN(requestedMonitorId)) {
            throw new Error("Invalid monitor ID");
        }

        // Default duration is 24 (h) if not defined in queryParam, limited to 720h (30d)
        const requestedDuration = Math.min(request.params.duration ? parseInt(request.params.duration, 10) : 24, 720);
        const overrideValue = value && parseFloat(value);

        const sqlHourOffset = Database.sqlHourOffset();

        const publicAvgPing = parseInt(
            await R.getCell(
                `
            SELECT AVG(ping) FROM monitor_group, \`group\`, heartbeat
            WHERE monitor_group.group_id = \`group\`.id
            AND heartbeat.time > ${sqlHourOffset}
            AND heartbeat.ping IS NOT NULL
            AND public = 1
            AND heartbeat.monitor_id = ?
            `,
                [-requestedDuration, requestedMonitorId]
            )
        );

        const badgeValues = { style };

        if (!publicAvgPing) {
            // return a "N/A" badge in naColor (grey), if monitor is not public / not available / non existent

            badgeValues.message = "N/A";
            badgeValues.color = badgeConstants.naColor;
        } else {
            const avgPing = parseInt(overrideValue ?? publicAvgPing);

            badgeValues.color = color;
            // use a given, custom labelColor or use the default badge label color (defined by badge-maker)
            badgeValues.labelColor = labelColor ?? "";
            // build a label string. If a custom label is given, override the default one (requestedDuration)
            badgeValues.label = filterAndJoin([
                labelPrefix,
                label ?? `Avg. Response (${requestedDuration}h)`,
                labelSuffix,
            ]);
            badgeValues.message = filterAndJoin([prefix, avgPing, suffix]);
        }

        // build the SVG based on given values
        const svg = makeBadge(badgeValues);

        response.type("image/svg+xml");
        response.send(svg);
    } catch (error) {
        sendHttpError(response, error.message);
    }
});

router.get("/api/badge/:id/cert-exp", cache("5 minutes"), async (request, response) => {
    allowAllOrigin(response);

    const date = request.query.date;

    const {
        label,
        labelPrefix,
        labelSuffix,
        prefix,
        suffix = date ? "" : badgeConstants.defaultCertExpValueSuffix,
        upColor = badgeConstants.defaultUpColor,
        warnColor = badgeConstants.defaultWarnColor,
        downColor = badgeConstants.defaultDownColor,
        warnDays = badgeConstants.defaultCertExpireWarnDays,
        downDays = badgeConstants.defaultCertExpireDownDays,
        labelColor,
        style = badgeConstants.defaultStyle,
        value, // for demo purpose only
    } = request.query;

    try {
        const requestedMonitorId = parseInt(request.params.id, 10);
        if (Number.isNaN(requestedMonitorId)) {
            throw new Error("Invalid monitor ID");
        }

        const overrideValue = value && parseFloat(value);
        const publicMonitor = await isMonitorPublic(requestedMonitorId);
        const badgeValues = { style };

        if (!publicMonitor) {
            // return a "N/A" badge in naColor (grey), if monitor is not public / not available / non existent

            badgeValues.message = "N/A";
            badgeValues.color = badgeConstants.naColor;
        } else {
            const tlsInfoBean = await R.findOne("monitor_tls_info", "monitor_id = ?", [requestedMonitorId]);

            if (!tlsInfoBean) {
                // return a "No/Bad Cert" badge in naColor (grey), if no cert saved (does not save bad certs?)
                badgeValues.message = "No/Bad Cert";
                badgeValues.color = badgeConstants.naColor;
            } else {
                const tlsInfo = JSON.parse(tlsInfoBean.info_json);

                if (!tlsInfo.valid) {
                    // return a "Bad Cert" badge in naColor (grey), when cert is not valid
                    badgeValues.message = "Bad Cert";
                    badgeValues.color = downColor;
                } else {
                    const daysRemaining = parseInt(overrideValue ?? tlsInfo.certInfo.daysRemaining);

                    if (daysRemaining > warnDays) {
                        badgeValues.color = upColor;
                    } else if (daysRemaining > downDays) {
                        badgeValues.color = warnColor;
                    } else {
                        badgeValues.color = downColor;
                    }
                    // use a given, custom labelColor or use the default badge label color (defined by badge-maker)
                    badgeValues.labelColor = labelColor ?? "";
                    // build a label string. If a custom label is given, override the default one
                    badgeValues.label = filterAndJoin([labelPrefix, label ?? "Cert Exp.", labelSuffix]);
                    badgeValues.message = filterAndJoin([
                        prefix,
                        date ? tlsInfo.certInfo.validTo : daysRemaining,
                        suffix,
                    ]);
                }
            }
        }

        // build the SVG based on given values
        const svg = makeBadge(badgeValues);

        response.type("image/svg+xml");
        response.send(svg);
    } catch (error) {
        sendHttpError(response, error.message);
    }
});

router.get("/api/badge/:id/response", cache("5 minutes"), async (request, response) => {
    allowAllOrigin(response);

    const {
        label,
        labelPrefix,
        labelSuffix,
        prefix,
        suffix = badgeConstants.defaultPingValueSuffix,
        color = badgeConstants.defaultPingColor,
        labelColor,
        style = badgeConstants.defaultStyle,
        value, // for demo purpose only
    } = request.query;

    try {
        const requestedMonitorId = parseInt(request.params.id, 10);
        if (Number.isNaN(requestedMonitorId)) {
            throw new Error("Invalid monitor ID");
        }

        const overrideValue = value && parseFloat(value);
        const publicMonitor = await isMonitorPublic(requestedMonitorId);
        const badgeValues = { style };

        if (!publicMonitor) {
            // return a "N/A" badge in naColor (grey), if monitor is not public / not available / non existent

            badgeValues.message = "N/A";
            badgeValues.color = badgeConstants.naColor;
        } else {
            const heartbeat = await Monitor.getPreviousHeartbeat(requestedMonitorId);

            if (!heartbeat.ping) {
                // return a "N/A" badge in naColor (grey), if previous heartbeat has no ping

                badgeValues.message = "N/A";
                badgeValues.color = badgeConstants.naColor;
            } else {
                const ping = parseInt(overrideValue ?? heartbeat.ping);

                badgeValues.color = color;
                // use a given, custom labelColor or use the default badge label color (defined by badge-maker)
                badgeValues.labelColor = labelColor ?? "";
                // build a label string. If a custom label is given, override the default one
                badgeValues.label = filterAndJoin([labelPrefix, label ?? "Response", labelSuffix]);
                badgeValues.message = filterAndJoin([prefix, ping, suffix]);
            }
        }

        // build the SVG based on given values
        const svg = makeBadge(badgeValues);

        response.type("image/svg+xml");
        response.send(svg);
    } catch (error) {
        sendHttpError(response, error.message);
    }
});

/**
 * Determines the status of the next beat in the push route handling.
 * @param {string} status - The reported new status.
 * @param {object} previousHeartbeat - The previous heartbeat object.
 * @param {number} maxretries - The maximum number of retries allowed.
 * @param {boolean} isUpsideDown - Indicates if the monitor is upside down.
 * @param {object} bean - The new heartbeat object.
 * @returns {void}
 */
function determineStatus(status, previousHeartbeat, maxretries, isUpsideDown, bean) {
    if (isUpsideDown) {
        status = flipStatus(status);
    }

    if (previousHeartbeat) {
        if (previousHeartbeat.status === UP && status === DOWN) {
            // Going Down
            if (maxretries > 0 && previousHeartbeat.retries < maxretries) {
                // Retries available
                bean.retries = previousHeartbeat.retries + 1;
                bean.status = PENDING;
            } else {
                // No more retries
                bean.retries = 0;
                bean.status = DOWN;
            }
        } else if (previousHeartbeat.status === PENDING && status === DOWN && previousHeartbeat.retries < maxretries) {
            // Retries available
            bean.retries = previousHeartbeat.retries + 1;
            bean.status = PENDING;
        } else {
            // No more retries or not pending
            if (status === DOWN) {
                bean.retries = previousHeartbeat.retries + 1;
                bean.status = status;
            } else {
                bean.retries = 0;
                bean.status = status;
            }
        }
    } else {
        // First beat?
        if (status === DOWN && maxretries > 0) {
            // Retries available
            bean.retries = 1;
            bean.status = PENDING;
        } else {
            // Retires not enabled
            bean.retries = 0;
            bean.status = status;
        }
    }
}

/**
 * Check whether a monitor is publc
 * @param {number} monitorID - Monitor id
 * @returns {Promise<boolean>} true if the monitor is public, otherwise false
 */
async function isMonitorPublic(monitorID) {
    let publicMonitor = await R.getRow(
        `
            SELECT monitor_group.monitor_id FROM monitor_group, \`group\`
            WHERE monitor_group.group_id = \`group\`.id
            AND monitor_group.monitor_id = ?
            AND public = 1
        `,
        [monitorID]
    );
    return !!publicMonitor;
}


/**
 * [需管理员鉴权] 更新设备坐标
 * POST /api/monitor/:id/coords  body: { lat, lng }
 */
router.post("/api/monitor/:id/coords", mapWriteRateLimit, authenticateRequest, async (request, response) => {
    allowDevAllOrigin(response);
    try {
        const monitorID = parseInt(request.params.id, 10);
        const lat = parseFloat(request.body?.lat);
        const lng = parseFloat(request.body?.lng);

        if (
            isNaN(monitorID) || monitorID <= 0 ||
            isNaN(lat) || isNaN(lng) ||
            lat < -90 || lat > 90 ||
            lng < -180 || lng > 180
        ) {
            return response.status(400).json({ ok: false, msg: "Invalid parameters" });
        }

        try {
            EmployeeAuthService.assertCanWrite(request.user);
        } catch (permErr) {
            return response.status(403).json({ ok: false, msg: permErr.message });
        }

        const ownerUserId = request.ownerUserId || request.user.id;
        const ownedMonitor = await R.getRow(
            "SELECT id FROM monitor WHERE id = ? AND user_id = ?",
            [monitorID, ownerUserId]
        );
        if (!ownedMonitor) {
            return response.status(404).json({ ok: false, msg: "Monitor not found" });
        }

        let monitorRegion = null;
        try {
            monitorRegion = await EmployeeAuthService.assertMonitorRegionAllowed(request.user, monitorID);
        } catch (permErr) {
            return response.status(403).json({ ok: false, msg: permErr.message });
        }

        // 更新数据库
        const updated = await R.exec(
            "UPDATE monitor_assets SET lat=?, lng=? WHERE monitor_id=?",
            [lat, lng, monitorID]
        );

        if (updated === 0) {
            // monitor_assets 行不存在时尝试插入
            await R.exec(
                "INSERT OR IGNORE INTO monitor_assets (monitor_id, lat, lng) VALUES (?, ?, ?)",
                [monitorID, lat, lng]
            );
        }

        // 同步更新关联的区域 MikroTik 根节点或库存资产坐标，避免重开弹窗/重启后坐标回漂
        try {
            await R.exec(
                "UPDATE regional_mikrotik_roots SET latitude = ?, longitude = ?, updated_at = CURRENT_TIMESTAMP WHERE monitor_id = ?",
                [lat, lng, monitorID]
            );
        } catch (syncErr) {
            if (!String(syncErr?.message || "").includes("no such table")) {
                log.warn("api", `Sync regional_mikrotik_roots coords failed for monitor ${monitorID}: ${syncErr.message}`);
            }
        }
        try {
            await R.exec(
                "UPDATE inventory_assets SET latitude = ?, longitude = ?, updated_at = CURRENT_TIMESTAMP WHERE current_monitor_id = ?",
                [lat, lng, monitorID]
            );
        } catch (syncErr) {
            if (!String(syncErr?.message || "").includes("no such table")) {
                log.warn("api", `Sync inventory_assets coords failed for monitor ${monitorID}: ${syncErr.message}`);
            }
        }

        // 【关键修复】清空页面缓存！状态页使用 apicache 缓存了 HTML（内含旧坐标数据的 window.preloadData）。
        // 如果不清缓存，用户立刻刷新页面时，拿到的还是 5 分钟内的旧 HTML 和旧坐标。
        apicache.clear();

        await EmployeeAuditService.record({
            actor: request.user,
            action: "monitor.coords",
            targetType: "monitor",
            targetId: monitorID,
            region: monitorRegion || null,
            summary: `Updated coordinates for monitor #${monitorID}`,
            after: { lat, lng },
        });

        try {
            const io = UptimeKumaServer.getInstance()?.io;
            if (io) {
                const deltaPayload = {
                    monitorID: String(monitorID),
                    lat,
                    lng,
                };
                io.to(ownerUserId).emit("monitorPositionDelta", deltaPayload);
                if (io.sockets && io.sockets.sockets) {
                    for (const s of io.sockets.sockets.values()) {
                        if (s && s.actorRole && s.actorRole !== "admin" && EmployeeAuthService.isRegionAllowed(s, monitorRegion)) {
                            s.emit("monitorPositionDelta", deltaPayload);
                        }
                    }
                }
            }
        } catch (broadcastErr) {
            log.warn("api", `Broadcast monitorPositionDelta failed for monitor ${monitorID}: ${broadcastErr.message}`);
        }

        response.json({ ok: true, msg: "Coordinates updated" });
    } catch (e) {
        log.error("api", `Update coords error: ${e.message}`);
        response.status(500).json({ ok: false, msg: e.message });
    }
});

/**
 * [需管理员鉴权] 更新设备连线路径（同时写入 cables.path 与 line_path 保证读写一致）
 * POST /api/monitor/:id/cable-path  body: { path }
 */
router.post("/api/monitor/:id/cable-path", mapWriteRateLimit, authenticateRequest, async (request, response) => {
    allowDevAllOrigin(response);
    try {
        const monitorID = parseInt(request.params.id, 10);
        if (isNaN(monitorID) || monitorID <= 0) {
            return response.status(400).json({ ok: false, msg: "Invalid monitor ID" });
        }

        const pathCheck = validateCablePath(request.body?.path);
        if (!pathCheck.ok) {
            return response.status(400).json({ ok: false, msg: pathCheck.msg });
        }
        const normalizedPath = pathCheck.path;

        try {
            EmployeeAuthService.assertCanWrite(request.user);
        } catch (permErr) {
            return response.status(403).json({ ok: false, msg: permErr.message });
        }

        const ownerUserId = request.ownerUserId || request.user.id;
        const ownedMonitor = await R.getRow(
            "SELECT id FROM monitor WHERE id = ? AND user_id = ?",
            [monitorID, ownerUserId]
        );
        if (!ownedMonitor) {
            return response.status(404).json({ ok: false, msg: "Monitor not found" });
        }

        let monitorRegion = null;
        try {
            monitorRegion = await EmployeeAuthService.assertMonitorRegionAllowed(request.user, monitorID);
        } catch (permErr) {
            return response.status(403).json({ ok: false, msg: permErr.message });
        }

        // 获取当前 cables JSON
        const asset = await R.findOne("monitor_assets", " monitor_id = ? ", [monitorID]);
        let cables = {};
        if (asset && asset.cables) {
            try { cables = JSON.parse(asset.cables); } catch (_) {}
        }

        // 同时更新 cables.path 与 line_path 列，确保 Monitor.toJSON()/toPublicJSON() 读取一致
        cables.path = normalizedPath;
        const cablesJson = JSON.stringify(cables);
        const linePathJson = JSON.stringify(normalizedPath);

        if (asset) {
            await R.exec(
                "UPDATE monitor_assets SET cables = ?, line_path = ? WHERE monitor_id = ?",
                [cablesJson, linePathJson, monitorID]
            );
        } else {
            await R.exec(
                "INSERT INTO monitor_assets (monitor_id, cables, line_path) VALUES (?, ?, ?)",
                [monitorID, cablesJson, linePathJson]
            );
        }

        apicache.clear();

        await EmployeeAuditService.record({
            actor: request.user,
            action: "monitor.cable_path",
            targetType: "monitor",
            targetId: monitorID,
            region: monitorRegion || null,
            summary: `Updated cable path for monitor #${monitorID}`,
        });

        try {
            const io = UptimeKumaServer.getInstance()?.io;
            if (io) {
                const pathDelta = {
                    monitorID: String(monitorID),
                    cablePath: normalizedPath,
                };
                io.to(ownerUserId).emit("monitorPathDelta", pathDelta);
                if (io.sockets && io.sockets.sockets) {
                    for (const s of io.sockets.sockets.values()) {
                        if (s && s.actorRole && s.actorRole !== "admin" && EmployeeAuthService.isRegionAllowed(s, monitorRegion)) {
                            s.emit("monitorPathDelta", pathDelta);
                        }
                    }
                }
            }
        } catch (broadcastErr) {
            log.warn("api", `Broadcast monitorPathDelta failed for monitor ${monitorID}: ${broadcastErr.message}`);
        }

        response.json({ ok: true, msg: "Cable path updated" });
    } catch (e) {
        log.error("api", `Update cable-path error: ${e.message}`);
        response.status(500).json({ ok: false, msg: e.message });
    }
});

router.validateCablePath = validateCablePath;
router.createMapWriteRateLimiter = createMapWriteRateLimiter;

module.exports = router;
