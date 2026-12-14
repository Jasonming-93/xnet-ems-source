/**
 * settings-socket-handler.js
 * ─────────────────────────────────────────
 * X-NET EMS — Settings Socket 处理器
 * 从 server.js 解耦，职责：系统设置的读写以及密码修改。
 */

const TranslatableError = require("../translatable-error");
const { passwordStrength } = require("check-password-strength");
const User = require("../model/user");
const { sendInfo } = require("../client");
const { Settings } = require("../settings");
const { resetChrome } = require("../monitor-types/real-browser-monitor-type");
const StatusPage = require("../model/status_page");
const DiscoveryHeartbeatService = require("../services/DiscoveryHeartbeatService");
const MonitoringOverviewService = require("../services/MonitoringOverviewService");
const EmployeeAuthService = require("../services/EmployeeAuthService");
const EmployeeAuditService = require("../services/EmployeeAuditService");

/**
 * @param {import("socket.io").Socket} socket
 * @param {object} deps 依赖注入 { checkLogin, server, getSettings, setSettings, setting, doubleCheckPassword }
 */
function settingsSocketHandler(socket, { checkLogin, server, getSettings, setSettings, setting, doubleCheckPassword }) {

    socket.on("getSettings", async (callback) => {
        try {
            checkLogin(socket);
            const data = await getSettings("general");
            if (!data.serverTimezone) {
                data.serverTimezone = await server.getTimezone();
            }
            if (data[DiscoveryHeartbeatService.SETTING_KEY_DEFAULT_SECONDS] === undefined) {
                data[DiscoveryHeartbeatService.SETTING_KEY_DEFAULT_SECONDS] = DiscoveryHeartbeatService.STALE_THRESHOLD_SECONDS;
            }
            if (data[DiscoveryHeartbeatService.SETTING_KEY_REGION_OVERRIDES] === undefined) {
                data[DiscoveryHeartbeatService.SETTING_KEY_REGION_OVERRIDES] = { ...DiscoveryHeartbeatService.DEFAULT_REGION_STALE_OVERRIDES };
            }
            const actor = EmployeeAuthService.getActorContext(socket);
            if (!actor.isAdmin) {
                const scopedData = {
                    serverTimezone: data.serverTimezone,
                };
                if (actor.canManageOfflineDefaults) {
                    scopedData[DiscoveryHeartbeatService.SETTING_KEY_DEFAULT_SECONDS] = data[DiscoveryHeartbeatService.SETTING_KEY_DEFAULT_SECONDS];
                    scopedData[DiscoveryHeartbeatService.SETTING_KEY_REGION_OVERRIDES] = data[DiscoveryHeartbeatService.SETTING_KEY_REGION_OVERRIDES];
                }
                return callback({
                    ok: true,
                    data: scopedData,
                });
            }
            callback({ ok: true, data });
        } catch (e) {
            callback({ ok: false, msg: e.message });
        }
    });

    socket.on("setSettings", async (data, currentPassword, callback) => {
        try {
            checkLogin(socket);
            EmployeeAuthService.assertAdmin(socket);

            // 如果当前关闭了鉴权，且本次想关闭鉴权 → 不需要验证
            // 如果当前开启了鉴权，且本次想关闭鉴权 → 必须验证当前密码
            const currentDisabledAuth = await setting("disableAuth");
            if (!currentDisabledAuth && data.disableAuth) {
                await doubleCheckPassword(socket, currentPassword);
            }

            // 启用鉴权时，强制踢掉全部已登录的 socket 客户端（GHSA-23q2-5gf8-gjpp）
            if (currentDisabledAuth && !data.disableAuth) {
                server.disconnectAllSocketClients(socket.userID, socket.id);
            }

            const previousChromeExecutable = await Settings.get("chromeExecutable");
            const previousNSCDStatus = await Settings.get("nscd");

            // Sanitize X-NET stale threshold settings before persisting
            if (data[DiscoveryHeartbeatService.SETTING_KEY_DEFAULT_SECONDS] !== undefined) {
                data[DiscoveryHeartbeatService.SETTING_KEY_DEFAULT_SECONDS] = DiscoveryHeartbeatService.sanitizeThresholdSeconds(
                    data[DiscoveryHeartbeatService.SETTING_KEY_DEFAULT_SECONDS]
                );
            }
            if (data[DiscoveryHeartbeatService.SETTING_KEY_REGION_OVERRIDES] !== undefined) {
                data[DiscoveryHeartbeatService.SETTING_KEY_REGION_OVERRIDES] = DiscoveryHeartbeatService.sanitizeRegionOverrides(
                    data[DiscoveryHeartbeatService.SETTING_KEY_REGION_OVERRIDES]
                );
            }

            await setSettings("general", data);
            server.entryPage = data.entryPage;

            await EmployeeAuditService.record({
                actor: socket,
                action: "settings.update",
                targetType: "settings",
                summary: "Updated system settings",
                after: data,
            });

            // Broadcast refreshed overview (including updated staleConfig) immediately — no restart needed
            try {
                if (server.io && socket.userID) {
                    const overview = await MonitoringOverviewService.getOverview();
                    server.io.to(socket.userID).emit("xnetMonitoringOverview", overview);
                }
            } catch { /* non-blocking */ }

            if (data.serverTimezone) {
                await server.setTimezone(data.serverTimezone);
            }

            if (previousChromeExecutable !== data.chromeExecutable) {
                const { log } = require("../../src/util");
                log.info("settings", "Chrome executable is changed. Resetting Chrome...");
                await resetChrome();
            }

            if (previousNSCDStatus !== data.nscd) {
                if (data.nscd) {
                    await server.startNSCDServices();
                } else {
                    await server.stopNSCDServices();
                }
            }

            callback({ ok: true, msg: "Saved.", msgi18n: true });

            await sendInfo(socket);
            await server.sendMaintenanceList(socket);
        } catch (e) {
            callback({ ok: false, msg: e.message });
        }
    });

    socket.on("setXnetOfflineDefaults", async (payload, callback) => {
        try {
            checkLogin(socket);
            EmployeeAuthService.assertCanWrite(socket);
            EmployeeAuthService.assertPermission(socket, EmployeeAuthService.PERM_OFFLINE_DEFAULTS);

            const safePayload = payload && typeof payload === "object" ? payload : {};
            const defaultSeconds = DiscoveryHeartbeatService.sanitizeThresholdSeconds(
                safePayload[DiscoveryHeartbeatService.SETTING_KEY_DEFAULT_SECONDS]
            );
            const regionOverrides = DiscoveryHeartbeatService.sanitizeRegionOverrides(
                safePayload[DiscoveryHeartbeatService.SETTING_KEY_REGION_OVERRIDES]
            );

            await Settings.set(DiscoveryHeartbeatService.SETTING_KEY_DEFAULT_SECONDS, defaultSeconds, "general");
            await Settings.set(DiscoveryHeartbeatService.SETTING_KEY_REGION_OVERRIDES, regionOverrides, "general");

            await EmployeeAuditService.record({
                actor: socket,
                action: "settings.offline_defaults",
                targetType: "settings",
                summary: `Updated global offline threshold defaults (${defaultSeconds}s)`,
                after: {
                    [DiscoveryHeartbeatService.SETTING_KEY_DEFAULT_SECONDS]: defaultSeconds,
                    [DiscoveryHeartbeatService.SETTING_KEY_REGION_OVERRIDES]: regionOverrides,
                },
            });

            try {
                if (server.io && socket.userID) {
                    const overview = await MonitoringOverviewService.getOverview();
                    server.io.to(socket.userID).emit("xnetMonitoringOverview", overview);
                }
            } catch { /* non-blocking */ }

            callback({
                ok: true,
                msg: "Saved.",
                msgi18n: true,
                data: {
                    [DiscoveryHeartbeatService.SETTING_KEY_DEFAULT_SECONDS]: defaultSeconds,
                    [DiscoveryHeartbeatService.SETTING_KEY_REGION_OVERRIDES]: regionOverrides,
                },
            });
        } catch (e) {
            callback({ ok: false, msg: e.message });
        }
    });

    socket.on("changePassword", async (password, callback) => {
        try {
            checkLogin(socket);

            if (!password.newPassword) {
                throw new Error("Invalid new password");
            }

            if (passwordStrength(password.newPassword).value === "Too weak") {
                throw new TranslatableError("passwordTooWeak");
            }

            let user = await doubleCheckPassword(socket, password.currentPassword);
            await user.resetPassword(password.newPassword);

            EmployeeAuthService.disconnectEmployeeSockets(server, user.id, socket.id);

            await EmployeeAuditService.record({
                actor: socket,
                action: "auth.change_password",
                targetType: "employee",
                targetId: user.id,
                summary: `User '${user.username}' changed own password`,
            });

            callback({
                ok: true,
                token: User.createJWT(user, server.jwtSecret),
                msg: "successAuthChangePassword",
                msgi18n: true,
            });
        } catch (e) {
            callback({ ok: false, msg: e.message, msgi18n: !!e.msgi18n });
        }
    });
}

module.exports = { settingsSocketHandler };
