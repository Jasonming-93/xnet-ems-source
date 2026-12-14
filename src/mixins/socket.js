import { io } from "socket.io-client";
import { useToast } from "vue-toastification";
import jwtDecode from "jwt-decode";
import Favico from "favico.js";
import dayjs from "dayjs";
import mitt from "mitt";

// ─── [Phase 1 Stabilization] 旁路状态观察层 ────────────────────────────────
import { RealtimeStateAdapter } from "../realtime-state/RealtimeStateAdapter.js";
import { DebugMetrics } from "../realtime-state/DebugMetrics.js";
import { FeatureFlags } from "../realtime-state/FeatureFlags.js";
// ─── [Phase 2 Validation] 双轨校验层 + 长期运行观测器 ────────────────────
import { DualTrackValidator } from "../realtime-state/DualTrackValidator.js";
import { LongRunObserver } from "../realtime-state/LongRunObserver.js";
// ─── [Phase 4 Production Hardening] 生产级稳定性层 ────────────────────────
import { WSMessageGuard } from "../realtime-state/WSMessageGuard.js";
import { invalidateCoordCache, invalidatePathCache } from "../engine/coordService.js";
import { WSQueueMonitor } from "../realtime-state/WSQueueMonitor.js";
import { ReconnectRecoveryManager } from "../realtime-state/ReconnectRecoveryManager.js";
import { ListenerAudit } from "../realtime-state/ListenerAudit.js";
import { MemoryStabilityMonitor } from "../realtime-state/MemoryStabilityMonitor.js";
import { StateVersionGuard } from "../realtime-state/StateVersionGuard.js";
import { ChaosSimulator } from "../realtime-state/ChaosSimulator.js";
// ─────────────────────────────────────────────────────────────────────────────

import { DOWN, MAINTENANCE, PENDING, UP } from "../util.ts";
import {
    getDevContainerServerHostname,
    isDevContainer,
    getToastSuccessTimeout,
    getToastErrorTimeout,
} from "../util-frontend.js";
const toast = useToast();

let socket;

const noSocketIOPages = [
    /^\/status-page$/, //  /status-page
    /^\/status/, // /status**
    /^\/$/, //  /
];

const favicon = new Favico({
    animation: "none",
});

export default {
    data() {
        return {
            info: {},
            socket: {
                token: null,
                firstConnect: true,
                connected: false,
                connectCount: 0,
                initedSocketIO: false,
            },
            username: null,
            employeeProfile: {
                id: null,
                username: null,
                role: "admin",
                allowedRegions: null,
                permissions: [],
                preferredLanguage: null,
            },
            remember: localStorage.remember !== "0",
            allowLoginDialog: false, // Allowed to show login dialog, but "loggedIn" have to be true too. This exists because prevent the login dialog show 0.1s in first before the socket server auth-ed.
            loggedIn: false,
            monitorList: {},
            monitorTypeList: {},
            maintenanceList: {},
            apiKeyList: {},
            heartbeatList: {},
            avgPingList: {},
            uptimeList: {},
            tlsInfoList: {},
            domainInfoList: {},
            notificationList: [],
            dockerHostList: [],
            remoteBrowserList: [],
            statusPageListLoaded: false,
            monitorListLoaded: false,
            _wsUpdateBuffer: [],
            statusPageList: [],
            proxyList: [],
            connectionErrorMsg: `${this.$t("Cannot connect to the socket server.")} ${this.$t("Reconnecting...")}`,
            showReverseProxyGuide: true,
            cloudflared: {
                cloudflareTunnelToken: "",
                installed: null,
                running: false,
                message: "",
                errorMessage: "",
                currentPassword: "",
            },
            faviconUpdateDebounce: null,
            emitter: mitt(),
            xnetMonitoringOverview: {
                undeployedCount: 0,
                pendingDiscoveryCount: 0,
                staleRegions: [],
                thresholdMinutes: 11,
                checkedAt: null,
            },
            _xnetOverviewTimer: null,
        };
    },

    beforeUnmount() {
        this._stopXnetOverviewPolling();
    },

    created() {
        this.initSocketIO();
    },

    methods: {
        /**
         * Initialize connection to socket server
         * @param {boolean} bypass Should the check for if we
         * are on a status page be bypassed?
         * @returns {void}
         */
        initSocketIO(bypass = false) {
            // No need to re-init
            if (this.socket.initedSocketIO) {
                return;
            }

            // No need to connect to the socket.io for status page
            if (!bypass && location.pathname) {
                for (let page of noSocketIOPages) {
                    if (location.pathname.match(page)) {
                        return;
                    }
                }
            }

            // Also don't need to connect to the socket.io for setup database page
            if (location.pathname === "/setup-database") {
                return;
            }

            this.socket.initedSocketIO = true;

            let protocol = location.protocol + "//";

            let url;
            const env = process.env.NODE_ENV || "production";
            if (env === "development" && isDevContainer()) {
                url = protocol + getDevContainerServerHostname();
            } else if (env === "development" || localStorage.dev === "dev") {
                url = protocol + location.hostname + ":3001";
            } else {
                // Connect to the current url
                url = undefined;
            }

            socket = io(url);

            // ─── [Phase 4] 生产级护栏：乱序保护、队列监控与重连恢复 ──────────
            ListenerAudit.auditSocket(socket);
            MemoryStabilityMonitor.start();
            ChaosSimulator.attach(socket);
            WSQueueMonitor.start();

            const originalOnevent = socket.onevent;
            socket.onevent = function(packet) {
                const args = packet.data || [];
                const event = args[0];
                const payloadArgs = args.slice(1);

                WSQueueMonitor.recordIncoming();

                // WSMessageGuard 会消费并移除最后一个参数 (如果它是 { _seq, _ts })
                if (!WSMessageGuard.check(event, payloadArgs)) {
                    WSQueueMonitor.recordDropped();
                    return; // 乱序或重复，丢弃
                }

                // 重连期间丢弃增量包
                const isDelta = ["updateMonitorIntoList", "heartbeat", "monitorPositionDelta", "monitorPathDelta"].includes(event);
                if (isDelta && !ReconnectRecoveryManager.canProcessDelta()) {
                    WSQueueMonitor.recordDropped();
                    return; // 丢弃
                }

                // 恢复 args 并继续执行
                packet.data = [event, ...payloadArgs];
                const res = originalOnevent.call(this, packet);
                
                WSQueueMonitor.recordProcessed();
                return res;
            };
            // ──────────────────────────────────────────────────────────────

            socket.on("info", (info) => {
                this.info = info;
            });

            socket.on("xnetMonitoringOverview", (overview) => {
                if (overview && typeof overview === "object") {
                    this.xnetMonitoringOverview = {
                        undeployedCount: Number(overview.undeployedCount || 0),
                        pendingDiscoveryCount: Number(overview.pendingDiscoveryCount || 0),
                        staleRegions: Array.isArray(overview.staleRegions) ? overview.staleRegions : [],
                        thresholdMinutes: Number(overview.thresholdMinutes || 11),
                        staleConfig: overview.staleConfig || null,
                        checkedAt: overview.checkedAt || null,
                    };
                }
            });

            socket.on("setup", (monitorID, data) => {
                this.$router.push("/setup");
            });

            socket.on("autoLogin", (monitorID, data) => {
                this.loggedIn = true;
                this.storage().token = "autoLogin";
                this.socket.token = "autoLogin";
                this.allowLoginDialog = false;
            });

            socket.on("loginRequired", () => {
                let token = this.storage().token;
                if (token && token !== "autoLogin") {
                    this.loginByToken(token);
                } else {
                    this.$root.storage().removeItem("token");
                    this.allowLoginDialog = true;
                }
            });

            socket.on("employeeProfile", (profile) => {
                if (profile && typeof profile === "object") {
                    const prefLang = profile.preferredLanguage || null;
                    this.employeeProfile = {
                        id: profile.id ?? null,
                        username: profile.username ?? null,
                        role: profile.role || "admin",
                        allowedRegions: Array.isArray(profile.allowedRegions) ? profile.allowedRegions : null,
                        permissions: Array.isArray(profile.permissions) ? profile.permissions : [],
                        preferredLanguage: prefLang,
                    };
                    if (prefLang && ["en", "zh-CN", "sw-KE"].includes(prefLang) && this.language !== prefLang) {
                        this.language = prefLang;
                    }
                }
            });

            socket.on("monitorList", (data) => {
                invalidateCoordCache();
                invalidatePathCache();
                this.assignMonitorUrlParser(data);
                
                // [Phase 10] UI Runtime Constraint: Incremental Patch for Snapshot
                for (const key in this.monitorList) {
                    if (!data[key]) {
                        delete this.monitorList[key];
                    }
                }
                for (const key in data) {
                    if (this.monitorList[key]) {
                        Object.assign(this.monitorList[key], data[key]);
                    } else {
                        this.monitorList[key] = data[key];
                    }
                }
                
                this.monitorListLoaded = true;

                // Flush any buffered updates that arrived during the sync phase
                while (this._wsUpdateBuffer.length > 0) {
                    const task = this._wsUpdateBuffer.shift();
                    try { task(); } catch (e) { console.error("Error in buffered WS task:", e); }
                }

                // ─── [Phase 1 旁路] 全量 Snapshot 到达，同步更新 Adapter 缓存 ───
                RealtimeStateAdapter.hydrate(data);
                DebugMetrics.setMarkerCount(Object.keys(data).length);
                // ─────────────────────────────────────────────────────────────

                // ─── [Phase 4 旁路] 通知重连管理器 Snapshot 已就绪 ───────
                ReconnectRecoveryManager.onSnapshotReceived();
                // ─────────────────────────────────────────────────────────────

                // ─── [Phase 2 旁路] 首次 Snapshot 到达后启动验证工具 ────────────────
                // 防止重连时重复启动（_validationStarted 防重入关）
                if (!this._validationStarted) {
                    this._validationStarted = true;
                    const monitorListGetter = () => this.monitorList;
                    DualTrackValidator.start(monitorListGetter);
                    LongRunObserver.start(() => this._wsUpdateBuffer?.length ?? 0);
                    // 将 runtime() 注入 window.__XNET_DEBUG__，防止循环依赖问题
                    if (typeof window !== "undefined" && window.__XNET_DEBUG__) {
                        window.__XNET_DEBUG__.runtime = () => LongRunObserver.runtime();
                    }

                    // ─── [Group Lifecycle] 首次加载后静默补建历史遗留状态页 ───
                    // 对所有已存在但缺少状态页的 Group Monitor（如 "1233"）自动补建。
                    // 仅在首次连接时运行一次，重连不再触发。
                    if (this.isAdmin) {
                        socket.emit("syncGroupStatusPages", (res) => {
                            if (res?.ok && res.created > 0) {
                                console.info(`[XNetEMS] Auto-synced ${res.created} Group Status Page(s).`);
                            }
                        });
                    }
                    // ─────────────────────────────────────────────────────────
                } else {
                    // 重连后新 Snapshot 到达：游运观测器重设基线，双轨校验器继续运行
                    if (FeatureFlags.ENABLE_DEBUG_METRICS) {
                        console.info("[XNET][OBSERVER] 重连后 Snapshot 到达，观测器继续运行。");
                    }
                }
                // ─────────────────────────────────────────────────────────────
            });


            socket.on("updateMonitorIntoList", (data) => {
                const handler = () => {
                    this.assignMonitorUrlParser(data);
                    Object.entries(data).forEach(([monitorID, updatedMonitor]) => {
                        // [Phase 4] State Rollback Protection
                        if (!StateVersionGuard.canUpdate(monitorID)) return;

                        // [Phase 10] UI Runtime Constraint: Object.assign Patch
                        if (this.monitorList[monitorID]) {
                            Object.assign(this.monitorList[monitorID], updatedMonitor);
                        } else {
                            this.monitorList[monitorID] = updatedMonitor;
                        }
                    });
                };
                // [FIX-Medium-Backpressure] 防止 _wsUpdateBuffer 无界增长导致 OOM崩溃
                if (!this.monitorListLoaded) {
                    if (this._wsUpdateBuffer.length < 1000) {
                        this._wsUpdateBuffer.push(handler);
                    } else {
                        console.warn("[XNetEMS] _wsUpdateBuffer overflow (>1000), dropping update task. monitorList Snapshot may have been lost.");
                    }
                } else {
                    handler();
                }
            });

            socket.on("deleteMonitorFromList", (monitorID) => {
                const handler = () => {
                    if (this.monitorList[monitorID]) {
                        delete this.monitorList[monitorID];
                    }
                };
                if (!this.monitorListLoaded) {
                    if (this._wsUpdateBuffer.length < 1000) {
                        this._wsUpdateBuffer.push(handler);
                    }
                } else {
                    handler();
                }
            });

            // [NEW] 坐标 Delta 事件处理器
            // 仅对 monitorList 中的对应项进行手术式局部更新，不触发全量重渲染
            socket.on("monitorPositionDelta", (data) => {
                const { monitorID, lat, lng } = data || {};
                if (!monitorID) return;
                DebugMetrics.recordWsEvent();
                const handler = () => {
                    if (this.monitorList[monitorID]) {
                        invalidateCoordCache(monitorID);
                        this.monitorList[monitorID].lat = lat;
                        this.monitorList[monitorID].lng = lng;
                        // 通知地图引擎进行增量更新（非 Vue 组件可监听此事件）
                        window.dispatchEvent(new CustomEvent("xnet:position-delta", {
                            detail: { monitorId: monitorID, lat, lng }
                        }));
                    }
                    // ─── [Phase 1 旁路] 通知 RealtimeStateAdapter ───
                    RealtimeStateAdapter.updateDevice(monitorID, { lat, lng });
                    // ─────────────────────────────────────────────────
                };
                if (!this.monitorListLoaded) {
                    if (this._wsUpdateBuffer.length < 1000) {
                        this._wsUpdateBuffer.push(handler);
                    } else {
                        DebugMetrics.recordDroppedEvents(1);
                    }
                } else {
                    handler();
                }
                DebugMetrics.setWsQueueSize(this._wsUpdateBuffer.length);
            });

            // [NEW] 线缆路径 Delta 事件处理器
            socket.on("monitorPathDelta", (data) => {
                const { monitorID, cablePath } = data || {};
                if (!monitorID) return;
                DebugMetrics.recordWsEvent();
                const handler = () => {
                    if (this.monitorList[monitorID]) {
                        invalidatePathCache(monitorID);
                        this.monitorList[monitorID].cablePath = cablePath;
                        window.dispatchEvent(new CustomEvent("xnet:path-delta", {
                            detail: { monitorId: monitorID, cablePath }
                        }));
                    }
                    // ─── [Phase 1 旁路] 通知 RealtimeStateAdapter ───
                    RealtimeStateAdapter.updateDevice(monitorID, { cablePath });
                    // ─────────────────────────────────────────────────
                };
                if (!this.monitorListLoaded) {
                    if (this._wsUpdateBuffer.length < 1000) this._wsUpdateBuffer.push(handler);
                } else {
                    handler();
                }
            });

            socket.on("monitorTypeList", (data) => {
                this.monitorTypeList = data;
            });

            socket.on("maintenanceList", (data) => {
                this.maintenanceList = data;
            });

            socket.on("apiKeyList", (data) => {
                this.apiKeyList = data;
            });

            socket.on("notificationList", (data) => {
                this.notificationList = data;
            });

            socket.on("statusPageList", (data) => {
                this.statusPageListLoaded = true;
                this.statusPageList = data;
            });

            socket.on("proxyList", (data) => {
                this.proxyList = data.map((item) => {
                    item.auth = !!item.auth;
                    item.active = !!item.active;
                    item.default = !!item.default;

                    return item;
                });
            });

            socket.on("dockerHostList", (data) => {
                this.dockerHostList = data;
            });

            socket.on("remoteBrowserList", (data) => {
                this.remoteBrowserList = data;
            });

            socket.on("heartbeat", (data) => {
                DebugMetrics.recordWsEvent();
                const handler = () => {
                    // [Phase 4] State Rollback Protection
                    if (!StateVersionGuard.canUpdate(data.monitorID)) return;

                    if (!(data.monitorID in this.heartbeatList)) {
                        this.heartbeatList[data.monitorID] = [];
                    }

                    this.heartbeatList[data.monitorID].push(data);

                    if (this.heartbeatList[data.monitorID].length >= 150) {
                        this.heartbeatList[data.monitorID].shift();
                    }

                    // Add to important list if it is important
                    // Also toast
                    if (data.important) {
                        if (this.monitorList[data.monitorID] !== undefined) {
                            if (data.status === 0) {
                                toast.error(`[${this.monitorList[data.monitorID].name}] [DOWN] ${data.msg}`, {
                                    timeout: getToastErrorTimeout(),
                                });
                            } else if (data.status === 1) {
                                toast.success(`[${this.monitorList[data.monitorID].name}] [Up] ${data.msg}`, {
                                    timeout: getToastSuccessTimeout(),
                                });
                            } else {
                                toast(`[${this.monitorList[data.monitorID].name}] ${data.msg}`);
                            }
                        }

                        this.emitter.emit("newImportantHeartbeat", data);
                    }

                    // ─── [Phase 1 旁路] 通知 Adapter 状态变化（心跳驱动状态更新）───
                    // 旧逻辑已在上方完整执行，这里不影响任何现有功能
                    RealtimeStateAdapter.updateDevice(data.monitorID, { status: data.status });
                    // ──────────────────────────────────────────────────────────────────
                };
                if (!this.monitorListLoaded) {
                    if (this._wsUpdateBuffer.length < 1000) {
                        this._wsUpdateBuffer.push(handler);
                    } else {
                        DebugMetrics.recordDroppedEvents(1);
                    }
                } else {
                    handler();
                }
            });

            socket.on("heartbeatList", (monitorID, data, overwrite = false) => {
                if (!(monitorID in this.heartbeatList) || overwrite) {
                    this.heartbeatList[monitorID] = data;
                } else {
                    this.heartbeatList[monitorID] = data.concat(this.heartbeatList[monitorID]);
                }
            });

            socket.on("avgPing", (monitorID, data) => {
                this.avgPingList[monitorID] = data;
            });

            socket.on("uptime", (monitorID, type, data) => {
                this.uptimeList[`${monitorID}_${type}`] = data;
            });

            socket.on("certInfo", (monitorID, data) => {
                this.tlsInfoList[monitorID] = JSON.parse(data);
            });

            socket.on("domainInfo", (monitorID, daysRemaining, expiresOn) => {
                this.domainInfoList[monitorID] = { daysRemaining: daysRemaining, expiresOn: expiresOn };
            });

            socket.on("connect_error", (err) => {
                console.error(`Failed to connect to the backend. Socket.io connect_error: ${err.message}`);
                this.connectionErrorMsg = `${this.$t("Cannot connect to the socket server.")} [${err}] ${this.$t("Reconnecting...")}`;
                this.showReverseProxyGuide = true;
                this.socket.connected = false;
                this.socket.firstConnect = false;
            });

            socket.on("disconnect", () => {
                console.log("disconnect");
                this.connectionErrorMsg = `${this.$t("Lost connection to the socket server.")} ${this.$t("Reconnecting...")}`;
                this.socket.connected = false;
                // [Phase 4] 暂停接收 Delta
                ReconnectRecoveryManager.onDisconnect();
            });

            socket.on("connect", () => {
                console.log("Connected to the socket server");
                this.socket.connectCount++;
                this.socket.connected = true;
                this.showReverseProxyGuide = false;

                // [FIX-High-Reconnect] 重置同步状态，强制重新拉取 Snapshot
                // [Phase 10 FIX] Do NOT wipe monitorList here to prevent layout shift.
                // Ghost nodes will be properly deleted by the incremental patch in "monitorList" event.
                this.monitorListLoaded = false;
                // this.monitorList = {};

                // [FIX-Medium-Backpressure] 清空缓冲队列，待 Snapshot 到达后重新充充
                this._wsUpdateBuffer = [];

                // Reset Heartbeat list if it is re-connect
                if (this.socket.connectCount >= 2) {
                    this.clearData();
                }

                this.socket.firstConnect = false;

                // ─── [Phase 1 旁路] 重连时清空 Adapter 缓存，等待新 Snapshot ───
                RealtimeStateAdapter.clear();
                DebugMetrics.recordReconnect();
                // ─────────────────────────────────────────────────────────────

                // ─── [Phase 4 旁路] 记录重连代数 ──────────────────────────────
                WSMessageGuard.onReconnect();
                ReconnectRecoveryManager.onReconnect();
                // ─────────────────────────────────────────────────────────────
            });

            // cloudflared
            socket.on("cloudflared_installed", (res) => (this.cloudflared.installed = res));
            socket.on("cloudflared_running", (res) => (this.cloudflared.running = res));
            socket.on("cloudflared_message", (res) => (this.cloudflared.message = res));
            socket.on("cloudflared_errorMessage", (res) => (this.cloudflared.errorMessage = res));
            socket.on("cloudflared_token", (res) => (this.cloudflared.cloudflareTunnelToken = res));

            socket.on("initServerTimezone", () => {
                socket.emit("initServerTimezone", dayjs.tz.guess());
            });

            socket.on("refresh", () => {
                location.reload();
            });
        },
        /**
         * parse all urls from list.
         * @param {object} data Monitor data to modify
         * @returns {object} list
         */
        assignMonitorUrlParser(data) {
            Object.entries(data).forEach(([monitorID, monitor]) => {
                monitor.getUrl = () => {
                    try {
                        return new URL(monitor.url);
                    } catch (_) {
                        return null;
                    }
                };
            });
            return data;
        },

        /**
         * The storage currently in use
         * @returns {Storage} Current storage
         */
        storage() {
            return this.remember ? localStorage : sessionStorage;
        },

        /**
         * Get payload of JWT cookie
         * @returns {(object | undefined)} JWT payload
         */
        getJWTPayload() {
            const jwtToken = this.$root.storage().token;

            if (jwtToken && jwtToken !== "autoLogin") {
                return jwtDecode(jwtToken);
            }
            return undefined;
        },

        /**
         * Get current socket
         * @returns {Socket} Current socket
         */
        getSocket() {
            return socket;
        },

        /**
         * Apply translation to a message if possible
         * @param {string | {key: string, values: object}} msg Message to translate
         * @returns {string} Translated message
         */
        applyTranslation(msg) {
            if (msg != null && typeof msg === "object") {
                return this.$t(msg.key, msg.values);
            } else {
                return this.$t(msg);
            }
        },

        /**
         * Show success or error toast dependent on response status code
         * @param {{ok:boolean, msg: string, msgi18n: false} | {ok:boolean, msg: string|{key: string, values: object}, msgi18n: true}} res Response object
         * @returns {void}
         */
        toastRes(res) {
            if (res.msgi18n) {
                res.msg = this.applyTranslation(res.msg);
            }

            if (res.ok) {
                toast.success(res.msg);
            } else {
                toast.error(res.msg);
            }
        },

        /**
         * Show a success toast
         * @param {string} msg Message to show
         * @returns {void}
         */
        toastSuccess(msg) {
            toast.success(this.$t(msg));
        },

        /**
         * Show an error toast
         * @param {string} msg Message to show
         * @returns {void}
         */
        toastError(msg) {
            toast.error(this.$t(msg));
        },

        /**
         * Callback for login
         * @callback loginCB
         * @param {object} res Response object
         */

        /**
         * Send request to log user in
         * @param {string} username Username to log in with
         * @param {string} password Password to log in with
         * @param {string} token User token
         * @param {loginCB} callback Callback to call with result
         * @returns {void}
         */
        login(username, password, token, callback) {
            socket.emit(
                "login",
                {
                    username,
                    password,
                    token,
                },
                (res) => {
                    if (res.tokenRequired) {
                        callback(res);
                    }

                    if (res.ok) {
                        this.storage().token = res.token;
                        this.socket.token = res.token;
                        this.loggedIn = true;
                        this.username = this.getJWTPayload()?.username;

                        // Trigger Chrome Save Password
                        history.pushState({}, "");
                    }

                    callback(res);
                }
            );
        },

        /**
         * Log in using a token
         * @param {string} token Token to log in with
         * @returns {void}
         */
        loginByToken(token) {
            socket.emit("loginByToken", token, (res) => {
                this.allowLoginDialog = true;

                if (!res.ok) {
                    this.logout();
                } else {
                    this.loggedIn = true;
                    this.username = this.getJWTPayload()?.username;
                }
            });
        },

        /**
         * Log out of the web application
         * @returns {void}
         */
        logout() {
            socket.emit("logout", () => {});
            this.storage().removeItem("token");
            this.socket.token = null;
            this.loggedIn = false;
            this.username = null;
            this.clearData();
        },

        refreshXnetMonitoringOverview() {
            if (!socket || !this.loggedIn) {
                return;
            }
            try {
                socket.emit("getMonitoringOverview", (res) => {
                    if (res && res.ok && res.data) {
                        this.xnetMonitoringOverview = {
                            undeployedCount: Number(res.data.undeployedCount || 0),
                            pendingDiscoveryCount: Number(res.data.pendingDiscoveryCount || 0),
                            staleRegions: Array.isArray(res.data.staleRegions) ? res.data.staleRegions : [],
                            thresholdMinutes: Number(res.data.thresholdMinutes || 11),
                            staleConfig: res.data.staleConfig || null,
                            checkedAt: res.data.checkedAt || null,
                        };
                    }
                });
            } catch {
                // ignore transient socket errors
            }
        },

        _startXnetOverviewPolling() {
            this._stopXnetOverviewPolling();
            this._xnetOverviewTimer = setInterval(() => {
                if (this.loggedIn) {
                    this.refreshXnetMonitoringOverview();
                }
            }, 60000);
        },

        _stopXnetOverviewPolling() {
            if (this._xnetOverviewTimer) {
                clearInterval(this._xnetOverviewTimer);
                this._xnetOverviewTimer = null;
            }
        },

        /**
         * Callback for general socket requests
         * @callback socketCB
         * @param {object} res Result of operation
         */
        /**
         * Prepare 2FA configuration
         * @param {socketCB} callback Callback for socket response
         * @returns {void}
         */
        prepare2FA(callback) {
            socket.emit("prepare2FA", callback);
        },

        /**
         * Save the current 2FA configuration
         * @param {any} secret Unused
         * @param {socketCB} callback Callback for socket response
         * @returns {void}
         */
        save2FA(secret, callback) {
            socket.emit("save2FA", callback);
        },

        /**
         * Disable 2FA for this user
         * @param {socketCB} callback Callback for socket response
         * @returns {void}
         */
        disable2FA(callback) {
            socket.emit("disable2FA", callback);
        },

        /**
         * Verify the provided 2FA token
         * @param {string} token Token to verify
         * @param {socketCB} callback Callback for socket response
         * @returns {void}
         */
        verifyToken(token, callback) {
            socket.emit("verifyToken", token, callback);
        },

        /**
         * Get current 2FA status
         * @param {socketCB} callback Callback for socket response
         * @returns {void}
         */
        twoFAStatus(callback) {
            socket.emit("twoFAStatus", callback);
        },

        /**
         * Get list of monitors
         * @param {socketCB} callback Callback for socket response
         * @returns {void}
         */
        getMonitorList(callback) {
            if (!callback) {
                callback = () => {};
            }
            socket.emit("getMonitorList", callback);
        },

        /**
         * Get list of maintenances
         * @param {socketCB} callback Callback for socket response
         * @returns {void}
         */
        getMaintenanceList(callback) {
            if (!callback) {
                callback = () => {};
            }
            socket.emit("getMaintenanceList", callback);
        },

        /**
         * Send list of API keys
         * @param {socketCB} callback Callback for socket response
         * @returns {void}
         */
        getAPIKeyList(callback) {
            if (!callback) {
                callback = () => {};
            }
            socket.emit("getAPIKeyList", callback);
        },

        /**
         * Add a monitor
         * @param {object} monitor Object representing monitor to add
         * @param {socketCB} callback Callback for socket response
         * @returns {void}
         */
        add(monitor, callback) {
            socket.emit("add", monitor, callback);
        },

        /**
         * Adds a maintenance
         * @param {object} maintenance Maintenance to add
         * @param {socketCB} callback Callback for socket response
         * @returns {void}
         */
        addMaintenance(maintenance, callback) {
            socket.emit("addMaintenance", maintenance, callback);
        },

        /**
         * Add monitors to maintenance
         * @param {number} maintenanceID Maintenance to modify
         * @param {number[]} monitors IDs of monitors to add
         * @param {socketCB} callback Callback for socket response
         * @returns {void}
         */
        addMonitorMaintenance(maintenanceID, monitors, callback) {
            socket.emit("addMonitorMaintenance", maintenanceID, monitors, callback);
        },

        /**
         * Add status page to maintenance
         * @param {number} maintenanceID Maintenance to modify
         * @param {number} statusPages ID of status page to add
         * @param {socketCB} callback Callback for socket response
         * @returns {void}
         */
        addMaintenanceStatusPage(maintenanceID, statusPages, callback) {
            socket.emit("addMaintenanceStatusPage", maintenanceID, statusPages, callback);
        },

        /**
         * Get monitors affected by maintenance
         * @param {number} maintenanceID Maintenance to read
         * @param {socketCB} callback Callback for socket response
         * @returns {void}
         */
        getMonitorMaintenance(maintenanceID, callback) {
            socket.emit("getMonitorMaintenance", maintenanceID, callback);
        },

        /**
         * Get status pages where maintenance is shown
         * @param {number} maintenanceID Maintenance to read
         * @param {socketCB} callback Callback for socket response
         * @returns {void}
         */
        getMaintenanceStatusPage(maintenanceID, callback) {
            socket.emit("getMaintenanceStatusPage", maintenanceID, callback);
        },

        /**
         * Delete monitor by ID
         * @param {number} monitorID ID of monitor to delete
         * @param {boolean} deleteChildren Whether to delete child monitors (for groups)
         * @param {socketCB} callback Callback for socket response
         * @returns {void}
         */
        deleteMonitor(monitorID, deleteChildren, callback) {
            socket.emit("deleteMonitor", monitorID, deleteChildren, callback);
        },

        /**
         * Delete specified maintenance
         * @param {number} maintenanceID Maintenance to delete
         * @param {socketCB} callback Callback for socket response
         * @returns {void}
         */
        deleteMaintenance(maintenanceID, callback) {
            socket.emit("deleteMaintenance", maintenanceID, callback);
        },

        /**
         * Add an API key
         * @param {object} key API key to add
         * @param {socketCB} callback Callback for socket response
         * @returns {void}
         */
        addAPIKey(key, callback) {
            socket.emit("addAPIKey", key, callback);
        },

        /**
         * Delete specified API key
         * @param {int} keyID ID of key to delete
         * @param {socketCB} callback Callback for socket response
         * @returns {void}
         */
        deleteAPIKey(keyID, callback) {
            socket.emit("deleteAPIKey", keyID, callback);
        },

        /**
         * Clear the hearbeat list
         * @returns {void}
         */
        clearData() {
            console.log("reset heartbeat list");
            this.heartbeatList = {};
        },

        /**
         * Upload the provided backup
         * @param {string} uploadedJSON JSON to upload
         * @param {string} importHandle Type of import. If set to
         * most data in database will be replaced
         * @param {socketCB} callback Callback for socket response
         * @returns {void}
         */
        uploadBackup(uploadedJSON, importHandle, callback) {
            socket.emit("uploadBackup", uploadedJSON, importHandle, callback);
        },

        /**
         * Clear events for a specified monitor
         * @param {number} monitorID ID of monitor to clear
         * @param {socketCB} callback Callback for socket response
         * @returns {void}
         */
        clearEvents(monitorID, callback) {
            socket.emit("clearEvents", monitorID, callback);
        },

        /**
         * Clear the heartbeats of a specified monitor
         * @param {number} monitorID Id of monitor to clear
         * @param {socketCB} callback Callback for socket response
         * @returns {void}
         */
        clearHeartbeats(monitorID, callback) {
            socket.emit("clearHeartbeats", monitorID, callback);
        },

        /**
         * Clear all statistics
         * @param {socketCB} callback Callback for socket response
         * @returns {void}
         */
        clearStatistics(callback) {
            socket.emit("clearStatistics", callback);
        },

        /**
         * Get monitor beats for a specific monitor in a time range
         * @param {number} monitorID ID of monitor to fetch
         * @param {number} period Time in hours from now
         * @param {socketCB} callback Callback for socket response
         * @returns {void}
         */
        getMonitorBeats(monitorID, period, callback) {
            socket.emit("getMonitorBeats", monitorID, period, callback);
        },

        /**
         * Retrieves monitor chart data.
         * @param {string} monitorID - The ID of the monitor.
         * @param {number} period - The time period for the chart data, in hours.
         * @param {socketCB} callback - The callback function to handle the chart data.
         * @returns {void}
         */
        getMonitorChartData(monitorID, period, callback) {
            socket.emit("getMonitorChartData", monitorID, period, callback);
        },
        /**
         * 响应式更新本地监控列表中的设备坐标（乐观更新 + 回滚模式）
         * @param {number|string} monitorId 设备ID
         * @param {number} lat 纬度
         * @param {number} lng 经度
         */
        updateMonitorCoordsLocally(monitorId, lat, lng, { skipSocketEmit = false } = {}) {
            const idStr = String(monitorId);
            if (!this.monitorList || !this.monitorList[idStr]) return;

            // 乐观更新：将前端状态先处理採用新坐标，实现即时质感
            const prevLat = this.monitorList[idStr].lat;
            const prevLng = this.monitorList[idStr].lng;
            this.monitorList[idStr].lat = lat;
            this.monitorList[idStr].lng = lng;

            if (skipSocketEmit) {
                return;
            }

            // 通知地图引擎立即预览严格新坐标
            window.dispatchEvent(new CustomEvent("xnet:position-delta", {
                detail: { monitorId, lat, lng }
            }));

            // [CTO 指令] 实时同步到后端入库
            // 服务端会通过 monitorPositionDelta 广播给所有客户端
            socket.emit("updateMonitorPosition", monitorId, lat, lng, (res) => {
                if (!res.ok) {
                    // 回滚：服务端失败时还原本地坐标，防止 Stale State 永久残留
                    console.error("[XNetEMS] Position sync failed, rolling back:", res.msg);
                    if (this.monitorList[idStr]) {
                        this.monitorList[idStr].lat = prevLat;
                        this.monitorList[idStr].lng = prevLng;
                        window.dispatchEvent(new CustomEvent("xnet:position-delta", {
                            detail: { monitorId, lat: prevLat, lng: prevLng }
                        }));
                    }
                }
            });
        },

        /**
         * 核心功能：快速更新线路走向并同步后端（乐观更新 + 回滚模式）
         * @param {number|string} monitorId 设备ID
         * @param {Array} pathData 坐标数组 [[lat, lng], ...]
         */
        updateLinePath(monitorId, pathData) {
            const idStr = String(monitorId);
            if (!this.monitorList || !this.monitorList[idStr]) return;

            // 乐观更新
            const prevPath = this.monitorList[idStr].cablePath;
            this.monitorList[idStr].cablePath = pathData;

            socket.emit("updateLinePath", monitorId, pathData, (res) => {
                if (res.ok) {
                    toast.success(this.$t("Path saved successfully!"));
                } else {
                    // 回滚线缆路径
                    console.error("[XNetEMS] Path sync failed, rolling back:", res.msg);
                    if (this.monitorList[idStr]) {
                        this.monitorList[idStr].cablePath = prevPath;
                        window.dispatchEvent(new CustomEvent("xnet:path-delta", {
                            detail: { monitorId, cablePath: prevPath }
                        }));
                    }
                    toast.error(res.msg);
                }
            });
        },
    },

    computed: {
        usernameFirstChar() {
            if (typeof this.username == "string" && this.username.length >= 1) {
                return this.username.charAt(0).toUpperCase();
            } else {
                return "🐻";
            }
        },

        lastHeartbeatList() {
            let result = {};

            for (let monitorID in this.heartbeatList) {
                let index = this.heartbeatList[monitorID].length - 1;
                result[monitorID] = this.heartbeatList[monitorID][index];
            }

            return result;
        },

        statusList() {
            let result = {};

            let unknown = {
                text: this.$t("Unknown"),
                color: "secondary",
            };

            for (let monitorID in this.lastHeartbeatList) {
                let lastHeartBeat = this.lastHeartbeatList[monitorID];

                if (!lastHeartBeat) {
                    result[monitorID] = unknown;
                } else if (lastHeartBeat.status === UP) {
                    result[monitorID] = {
                        text: this.$t("Up"),
                        color: "primary",
                    };
                } else if (lastHeartBeat.status === DOWN) {
                    result[monitorID] = {
                        text: this.$t("Down"),
                        color: "danger",
                    };
                } else if (lastHeartBeat.status === PENDING) {
                    result[monitorID] = {
                        text: this.$t("Pending"),
                        color: "warning",
                    };
                } else if (lastHeartBeat.status === MAINTENANCE) {
                    result[monitorID] = {
                        text: this.$t("statusMaintenance"),
                        color: "maintenance",
                    };
                } else {
                    result[monitorID] = unknown;
                }
            }

            return result;
        },

        stats() {
            let result = {
                active: 0,
                up: 0,
                down: 0,
                maintenance: 0,
                pending: 0,
                unknown: 0,
                pause: 0,
            };

            for (let monitorID in this.$root.monitorList) {
                let beat = this.$root.lastHeartbeatList[monitorID];
                let monitor = this.$root.monitorList[monitorID];

                if (monitor && !monitor.active) {
                    result.pause++;
                } else if (beat) {
                    result.active++;
                    if (beat.status === UP) {
                        result.up++;
                    } else if (beat.status === DOWN) {
                        result.down++;
                    } else if (beat.status === MAINTENANCE) {
                        result.maintenance++;
                    } else {
                        // PENDING (2) from pending-deploy interception, and any
                        // other non-UP/DOWN/MAINTENANCE status all land here.
                        result.unknown++;
                    }
                } else if (monitor?.physicalStatus === "pending-deploy") {
                    // No heartbeat yet but pending-deploy — count as active + unknown
                    result.active++;
                    result.unknown++;
                } else {
                    result.unknown++;
                }
            }

            return result;
        },

        /**
         *  Frontend Version
         *  It should be compiled to a static value while building the frontend.
         *  Please see ./config/vite.config.js, it is defined via vite.js
         * @returns {string} Current version
         */
        frontendVersion() {
            // eslint-disable-next-line no-undef
            return FRONTEND_VERSION;
        },

        /**
         * Are both frontend and backend in the same version?
         * @returns {boolean} The frontend and backend match?
         */
        isFrontendBackendVersionMatched() {
            if (!this.info.version) {
                return true;
            }
            return this.info.version === this.frontendVersion;
        },

        isAdmin() {
            return Boolean(this.loggedIn && (this.employeeProfile?.role || "admin") === "admin");
        },

        isOperator() {
            return this.loggedIn && this.employeeProfile?.role === "operator";
        },

        isViewer() {
            return this.loggedIn && this.employeeProfile?.role === "viewer";
        },

        canWrite() {
            return this.isAdmin || this.isOperator;
        },

        canDelete() {
            return this.isAdmin;
        },

        canViewWinbox() {
            return this.isAdmin || this.isOperator;
        },

        canManagePushUrl() {
            return this.isAdmin || Boolean(
                this.loggedIn &&
                Array.isArray(this.employeeProfile?.permissions) &&
                this.employeeProfile.permissions.includes("push_url")
            );
        },

        canManageOfflineDefaults() {
            return this.isAdmin || Boolean(
                this.loggedIn &&
                Array.isArray(this.employeeProfile?.permissions) &&
                this.employeeProfile.permissions.includes("offline_defaults")
            );
        },
    },

    watch: {
        // Update Badge
        "stats.down"(to, from) {
            if (to !== from) {
                if (this.faviconUpdateDebounce != null) {
                    clearTimeout(this.faviconUpdateDebounce);
                }
                this.faviconUpdateDebounce = setTimeout(() => {
                    favicon.badge(to);
                }, 1000);
            }
        },

        // Reload the SPA if the server version is changed.
        "info.version"(to, from) {
            if (from && from !== to) {
                window.location.reload();
            }
        },

        remember() {
            localStorage.remember = this.remember ? "1" : "0";
        },

        // Reconnect the socket io, if status-page to dashboard
        "$route.fullPath"(newValue, oldValue) {
            if (newValue) {
                for (let page of noSocketIOPages) {
                    if (newValue.match(page)) {
                        return;
                    }
                }
            }

            this.initSocketIO();
        },

        loggedIn(val) {
            if (val) {
                this.refreshXnetMonitoringOverview();
                this._startXnetOverviewPolling();
            } else {
                this._stopXnetOverviewPolling();
                this.xnetMonitoringOverview = {
                    undeployedCount: 0,
                    pendingDiscoveryCount: 0,
                    staleRegions: [],
                    thresholdMinutes: 11,
                    checkedAt: null,
                };
                this.employeeProfile = {
                    id: null,
                    username: null,
                    role: "admin",
                    allowedRegions: null,
                    permissions: [],
                    preferredLanguage: null,
                };
            }
        },
    },
};
