import isFQDN from "validator/lib/isFQDN";
import isIP from "validator/lib/isIP";

/**
 * X-NET EMS — Monitor Payload Builder
 * ============================================================
 * Extracts validation and payload formatting logic from EditMonitor.vue.
 * Returns either an error structure or a fully formatted payload ready for backend submission.
 */

export function validateMonitorPayload(monitor) {
    if (monitor.body && (!monitor.httpBodyEncoding || monitor.httpBodyEncoding === "json")) {
        try {
            JSON.parse(monitor.body);
        } catch (err) {
            return { ok: false, msgKey: "BodyInvalidFormatBecause", msgParams: { error: err.message } };
        }
    }
    if (monitor.headers) {
        try {
            JSON.parse(monitor.headers);
        } catch (err) {
            return { ok: false, msgKey: "HeadersInvalidFormatBecause", msgParams: { error: err.message } };
        }
    }
    if (monitor.type === "docker") {
        if (monitor.docker_host == null) {
            return { ok: false, msgKey: "DockerHostRequired" };
        }
    }

    if (monitor.type === "rabbitmq") {
        if (monitor.rabbitmqNodes.length === 0) {
            return { ok: false, msgKey: "rabbitmqNodesRequired" };
        }
        if (!monitor.rabbitmqNodes.every((node) => node.startsWith("http://") || node.startsWith("https://"))) {
            return { ok: false, msgKey: "rabbitmqNodesInvalid" };
        }
    }

    // Validate MQTT WebSocket Path pattern if present
    if (monitor.type === "mqtt" && monitor.mqttWebsocketPath) {
        const pattern = /^\/[A-Za-z0-9-_&()*+]*$/;
        if (!pattern.test(monitor.mqttWebsocketPath)) {
            return { ok: false, msgKey: "mqttWebsocketPathInvalid" };
        }
    }

    // Validate Globalping location if present
    if (monitor.type === "globalping" && monitor.location) {
        if (monitor.location.includes(",")) {
            return { ok: false, msgKey: "GlobalpingMultipleLocationsError" };
        }
    }

    // Validate hostname field input for various monitors
    if (
        ["dns", "port", "ping", "steam", "gamedig", "radius", "tailscale-ping", "smtp", "snmp"].includes(monitor.type) &&
        monitor.hostname
    ) {
        let hostname = monitor.hostname.trim();

        if (monitor.type === "dns" && monitor.dns_resolve_type !== "PTR" && isIP(hostname)) {
            return { ok: false, msgKey: "hostnameCannotBeIP" };
        }

        // Root zone "." is valid for DNS but not recognized by isFQDN
        const isRootZone = monitor.type === "dns" && hostname === ".";
        if (
            !isRootZone &&
            !isFQDN(hostname, {
                allow_wildcard: monitor.type === "dns",
                require_tld: false,
                allow_underscores: true,
                allow_trailing_dot: true,
            }) &&
            !isIP(hostname)
        ) {
            if (monitor.type === "dns") {
                return { ok: false, msgKey: "invalidDNSHostname" };
            } else {
                return { ok: false, msgKey: "invalidHostnameOrIP" };
            }
        }
    }

    // monitor type : url protocol restrictions
    // null is no restriction, as long as it is able to be parsed by new URL()
    const acceptList = {
        http: ["http:", "https:"],
        keyword: ["http:", "https:"],
        "json-query": ["http:", "https:"],
        "websocket-upgrade": ["ws:", "wss:"],
        "real-browser": null,
        mqtt: ["mqtt:", "ws:", "wss:"],
    };

    if (monitor.type in acceptList) {
        const allowedProtocols = acceptList[monitor.type];

        try {
            let url;

            // Special handling for MQTT, because it was wrongly used hostname field to store the URL.
            if (monitor.type === "mqtt") {
                url = new URL(monitor.hostname);
            } else {
                url = new URL(monitor.url);
            }

            if (allowedProtocols && !allowedProtocols.includes(url.protocol)) {
                return { ok: false, msgKey: "invalidURL" };
            }

            // No empty hostname (mainly for non-http/ws URLs)
            if (!url.host) {
                return { ok: false, msgKey: "invalidURL" };
            }
        } catch (e) {
            return { ok: false, msgKey: "invalidURL" };
        }
    }

    return { ok: true };
}

export function formatMonitorPayload(monitor) {
    // Clone to prevent mutating original form data directly (if needed),
    // but typically modifying it before send is fine. We return a new object.
    const payload = JSON.parse(JSON.stringify(monitor));

    // Beautify the JSON format (only if httpBodyEncoding is not set or === json)
    if (payload.body && (!payload.httpBodyEncoding || payload.httpBodyEncoding === "json")) {
        try {
            payload.body = JSON.stringify(JSON.parse(payload.body), null, 4);
        } catch (e) {
            // Should be caught by validateMonitorPayload first, safely ignore
        }
    }

    const monitorTypesWithEncodingAllowed = ["http", "keyword", "json-query"];
    if (payload.type && !monitorTypesWithEncodingAllowed.includes(payload.type)) {
        payload.httpBodyEncoding = null;
    }

    if (payload.headers) {
        try {
            payload.headers = JSON.stringify(JSON.parse(payload.headers), null, 4);
        } catch (e) {
            // Should be caught by validateMonitorPayload first, safely ignore
        }
    }

    if (payload.hostname) {
        payload.hostname = payload.hostname.trim();
    }

    if (payload.url) {
        payload.url = payload.url.trim();
    }

    if (payload.databaseConnectionString) {
        payload.databaseConnectionString = payload.databaseConnectionString.trim();
    }

    if (payload.type === "oracledb") {
        if (payload.basic_auth_user) {
            payload.basic_auth_user = payload.basic_auth_user.trim();
        }

        if (payload.basic_auth_pass) {
            payload.basic_auth_pass = payload.basic_auth_pass.trim();
        }
    }

    return payload;
}
