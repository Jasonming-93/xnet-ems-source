/**
 * X-NET EMS — Heartbeat Tooltip / Message Localizer
 *
 * Translates backend-generated English heartbeat messages (Push/Discovery/Manual/Ping/HTTP/Timeout)
 * into the active system language (en / zh-CN / sw-KE) without altering stored DB records.
 */

/**
 * Localize a heartbeat message string using the active Vue i18n `$t` function.
 *
 * @param {string|null|undefined} rawMsg
 * @param {Function} t
 * @returns {string}
 */
export function formatHeartbeatMessage(rawMsg, t) {
    const msg = String(rawMsg || "").trim();
    if (!msg || typeof t !== "function") {
        return msg;
    }

    const lower = msg.toLowerCase();

    // 1. Push timeout: "No heartbeat in the time window"
    if (lower === "no heartbeat in the time window" || lower.includes("no heartbeat in the time window")) {
        return t("hb_msg_no_heartbeat_window");
    }

    // 2. MikroTik Discovery Online (with optional " | Region | IP | MAC" suffix)
    if (lower.startsWith("mikrotik discovery online")) {
        const rest = msg.slice("MikroTik Discovery Online".length).trim();
        const prefix = t("hb_msg_mikrotik_discovery_online");
        return rest ? `${prefix} ${rest}` : prefix;
    }

    // 3. Generic Discovery Online / Offline
    if (lower === "discovery online") {
        return t("hb_msg_discovery_online");
    }
    if (lower === "discovery offline") {
        return t("hb_msg_discovery_offline");
    }

    // 4. Stale watchdog offline:
    //    "ONU Offline: no discovery report for 95s (> 90s, last seen ...)"
    //    "ONU Offline: no discovery report for 12m (> 11m, last seen ...)"
    const staleSecMatch = msg.match(/no discovery report for\s+(\d+)s\s*\(>\s*(\d+)s(?:,\s*last seen\s+([^)]+))?\)/i);
    if (staleSecMatch) {
        return t("hb_msg_discovery_stale_seconds", {
            elapsed: staleSecMatch[1],
            threshold: staleSecMatch[2],
            lastSeen: staleSecMatch[3] ? staleSecMatch[3].trim() : "-",
        });
    }
    const staleMinMatch = msg.match(/no discovery report for\s+(\d+)m\s*\(>\s*(\d+)m(?:,\s*last seen\s+([^)]+))?\)/i);
    if (staleMinMatch) {
        return t("hb_msg_discovery_stale_minutes", {
            elapsed: staleMinMatch[1],
            threshold: staleMinMatch[2],
            lastSeen: staleMinMatch[3] ? staleMinMatch[3].trim() : "-",
        });
    }

    // 5. Regional MikroTik Root initial heartbeat
    if (lower === "regional mikrotik root") {
        return t("hb_msg_regional_mikrotik_root");
    }

    // 6. Maintenance
    if (lower === "monitor under maintenance") {
        return t("hb_msg_under_maintenance");
    }

    // 7. Pending deployment
    if (lower.includes("pending deployment") || msg.includes("设备待部署")) {
        return t("hb_msg_pending_deployment");
    }

    // 8. AbortSignal timeout: "timeout by AbortSignal (10s)"
    const timeoutMatch = msg.match(/timeout by abortsignal\s*\((\d+)s\)/i);
    if (timeoutMatch) {
        return t("hb_msg_timeout_seconds", { seconds: timeoutMatch[1] });
    }

    // 9. Simple status words
    if (lower === "ok" || lower === "200 - ok") {
        return t("hb_msg_ok");
    }
    if (lower === "healthy") {
        return t("hb_msg_healthy");
    }
    if (lower === "paused") {
        return t("Paused");
    }
    if (lower === "pending") {
        return t("Pending");
    }

    return msg;
}
