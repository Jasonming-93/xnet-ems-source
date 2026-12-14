let express = require("express");
const apicache = require("../modules/apicache");
const { UptimeKumaServer } = require("../uptime-kuma-server");
const StatusPage = require("../model/status_page");
const StatusPageService = require("../services/StatusPageService");
const { allowDevAllOrigin, sendHttpError } = require("../util-server");
const { R } = require("redbean-node");
const { badgeConstants } = require("../../src/util");
const { makeBadge } = require("badge-maker");
const { UptimeCalculator } = require("../uptime-calculator");
const { authenticateRequest } = require("./api-realtime-router");
const EmployeeAuthService = require("../services/EmployeeAuthService");

let router = express.Router();

const server = UptimeKumaServer.getInstance();

// Status pages are internal-only (authenticated front view at /manage-status-page)
router.get("/status/:slug", async (request, response) => {
    response.redirect("/manage-status-page");
});

router.get("/status/:slug/rss", authenticateRequest, async (request, response) => {
    let slug = request.params.slug;
    slug = slug.toLowerCase();
    const actor = EmployeeAuthService.getActorContext(request.user);
    if (!actor.isAdmin) {
        return response.status(403).json({ ok: false, msg: "Permission denied: admin privileges required." });
    }
    await StatusPage.handleStatusPageRSSResponse(response, slug, request);
});

router.get("/status", async (request, response) => {
    response.redirect("/manage-status-page");
});

router.get("/status-page", async (request, response) => {
    response.redirect("/manage-status-page");
});

// Status page config, incident, monitor list (Authenticated + Server-side Region Filtered)
router.get("/api/status-page/:slug", authenticateRequest, async (request, response) => {
    allowDevAllOrigin(response);
    let slug = request.params.slug;
    slug = slug.toLowerCase();

    try {
        if (slug === StatusPageService.DEFAULT_STATUS_PAGE_SLUG) {
            try {
                await StatusPageService.ensureDefaultStatusPageAndSyncDeployed();
            } catch (e) {
                // Non-blocking: fall through to normal lookup
            }
        }

        // Get Status Page
        let statusPage = await R.findOne("status_page", " slug = ? ", [slug]);

        if (!statusPage) {
            sendHttpError(response, "Status Page Not Found");
            return null;
        }

        let statusPageData = await StatusPage.getStatusPageData(statusPage);
        const actor = EmployeeAuthService.getActorContext(request.user);
        if (!actor.isAdmin) {
            if (Array.isArray(statusPageData.publicGroupList)) {
                statusPageData.publicGroupList = statusPageData.publicGroupList.filter((group) =>
                    EmployeeAuthService.isRegionAllowed(request.user, group?.name)
                );
            }
            // Incidents & maintenance are global (not region-scoped); strip for non-admins
            statusPageData.incident = null;
            statusPageData.incidents = [];
            statusPageData.maintenanceList = [];
        }

        // Response
        response.json(statusPageData);
    } catch (error) {
        sendHttpError(response, error.message);
    }
});

// Status Page Polling Data (Authenticated + Server-side Region Filtered)
router.get("/api/status-page/heartbeat/:slug", authenticateRequest, async (request, response) => {
    allowDevAllOrigin(response);

    try {
        let heartbeatList = {};
        let uptimeList = {};

        let slug = request.params.slug;
        slug = slug.toLowerCase();
        let statusPageID = await StatusPage.slugToID(slug);
        if (!statusPageID) {
            return response.json({ heartbeatList, uptimeList });
        }

        const actor = EmployeeAuthService.getActorContext(request.user);
        let rows = await R.getAll(
            `
            SELECT monitor_group.monitor_id, \`group\`.name AS group_name
            FROM monitor_group, \`group\`
            WHERE monitor_group.group_id = \`group\`.id
            AND public = 1
            AND \`group\`.status_page_id = ?
        `,
            [statusPageID]
        );

        if (!actor.isAdmin) {
            rows = rows.filter((row) => EmployeeAuthService.isRegionAllowed(request.user, row.group_name));
        }

        const monitorIDList = rows.map((row) => row.monitor_id);

        for (let monitorID of monitorIDList) {
            let list = await R.getAll(
                `
                    SELECT * FROM heartbeat
                    WHERE monitor_id = ?
                    ORDER BY time DESC
                    LIMIT 100
            `,
                [monitorID]
            );

            list = R.convertToBeans("heartbeat", list);
            heartbeatList[monitorID] = list.reverse().map((row) => row.toPublicJSON());

            const uptimeCalculator = await UptimeCalculator.getUptimeCalculator(monitorID);
            uptimeList[`${monitorID}_24`] = uptimeCalculator.get24Hour().uptime;
        }

        response.json({
            heartbeatList,
            uptimeList,
        });
    } catch (error) {
        sendHttpError(response, error.message);
    }
});

// Status page's manifest.json (Authenticated)
router.get("/api/status-page/:slug/manifest.json", authenticateRequest, async (request, response) => {
    allowDevAllOrigin(response);
    let slug = request.params.slug;
    slug = slug.toLowerCase();

    try {
        // Get Status Page
        let statusPage = await R.findOne("status_page", " slug = ? ", [slug]);

        if (!statusPage) {
            sendHttpError(response, "Not Found");
            return;
        }

        // Response
        response.json({
            name: statusPage.title,
            start_url: "/status/" + statusPage.slug,
            display: "standalone",
            icons: [
                {
                    src: statusPage.icon,
                    sizes: "128x128",
                    type: "image/png",
                },
            ],
        });
    } catch (error) {
        sendHttpError(response, error.message);
    }
});

router.get("/api/status-page/:slug/incident-history", authenticateRequest, async (request, response) => {
    allowDevAllOrigin(response);

    try {
        const actor = EmployeeAuthService.getActorContext(request.user);
        if (!actor.isAdmin) {
            return response.status(403).json({ ok: false, msg: "Admin permission required" });
        }

        let slug = request.params.slug;
        slug = slug.toLowerCase();
        let statusPageID = await StatusPage.slugToID(slug);

        if (!statusPageID) {
            sendHttpError(response, "Status Page Not Found");
            return;
        }

        const cursor = request.query.cursor || null;
        const result = await StatusPage.getIncidentHistory(statusPageID, cursor, true);
        response.json({
            ok: true,
            ...result,
        });
    } catch (error) {
        sendHttpError(response, error.message);
    }
});

// overall status-page status badge (Authenticated)
router.get("/api/status-page/:slug/badge", authenticateRequest, async (request, response) => {
    allowDevAllOrigin(response);
    let slug = request.params.slug;
    slug = slug.toLowerCase();
    const statusPageID = await StatusPage.slugToID(slug);
    const {
        label,
        upColor = badgeConstants.defaultUpColor,
        downColor = badgeConstants.defaultDownColor,
        partialColor = "#F6BE00",
        maintenanceColor = "#808080",
        style = badgeConstants.defaultStyle,
    } = request.query;

    try {
        const actor = EmployeeAuthService.getActorContext(request.user);
        let rows = await R.getAll(
            `
            SELECT monitor_group.monitor_id, \`group\`.name AS group_name
            FROM monitor_group, \`group\`
            WHERE monitor_group.group_id = \`group\`.id
            AND public = 1
            AND \`group\`.status_page_id = ?
        `,
            [statusPageID]
        );
        if (!actor.isAdmin) {
            rows = rows.filter((row) => EmployeeAuthService.isRegionAllowed(request.user, row.group_name));
        }
        let monitorIDList = rows.map((row) => row.monitor_id);

        let hasUp = false;
        let hasDown = false;
        let hasMaintenance = false;

        for (let monitorID of monitorIDList) {
            // retrieve the latest heartbeat
            let beat = await R.getAll(
                `
                    SELECT * FROM heartbeat
                    WHERE monitor_id = ?
                    ORDER BY time DESC
                    LIMIT 1
            `,
                [monitorID]
            );

            // to be sure, when corresponding monitor not found
            if (beat.length === 0) {
                continue;
            }
            // handle status of beat
            if (beat[0].status === 3) {
                hasMaintenance = true;
            } else if (beat[0].status === 2) {
                // ignored
            } else if (beat[0].status === 1) {
                hasUp = true;
            } else {
                hasDown = true;
            }
        }

        const badgeValues = { style };

        if (!hasUp && !hasDown && !hasMaintenance) {
            // return a "N/A" badge in naColor (grey), if monitor is not public / not available / non exsitant

            badgeValues.message = "N/A";
            badgeValues.color = badgeConstants.naColor;
        } else {
            if (hasMaintenance) {
                badgeValues.label = label ? label : "";
                badgeValues.color = maintenanceColor;
                badgeValues.message = "Maintenance";
            } else if (hasUp && !hasDown) {
                badgeValues.label = label ? label : "";
                badgeValues.color = upColor;
                badgeValues.message = "Up";
            } else if (hasUp && hasDown) {
                badgeValues.label = label ? label : "";
                badgeValues.color = partialColor;
                badgeValues.message = "Degraded";
            } else {
                badgeValues.label = label ? label : "";
                badgeValues.color = downColor;
                badgeValues.message = "Down";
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

module.exports = router;
