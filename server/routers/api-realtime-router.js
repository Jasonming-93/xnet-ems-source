/**
 * api-realtime-router.js
 * ============================================================
 * X-NET EMS — 实时对账接口 (Real-time Reconciliation Router)
 *
 * 职责：
 *   - 提供 /api/realtime/reconcile 接口，供前端断线重连对账
 *   - 优先使用 DomainSequenceBuffer 进行增量 (delta) 同步
 *   - 当增量事件被挤出滑动窗口、epoch 改变、或没有 lastAckSeq 时，自动回退到全量快照 (full_snapshot)
 *   - 强制进行 JWT 鉴权以防数据泄露，并根据 userID 隔离数据域
 */

const express = require("express");
const jwt = require("jsonwebtoken");
const { R } = require("redbean-node");
const { shake256, SHAKE256_LENGTH, allowDevAllOrigin } = require("../util-server");
const { UptimeKumaServer } = require("../uptime-kuma-server");
const { Settings } = require("../settings");
const { log } = require("../../src/util");
const DomainSequence = require("../core/DomainSequence");
const DomainSequenceBuffer = require("../core/DomainSequenceBuffer");
const EmployeeAuthService = require("../services/EmployeeAuthService");

const router = express.Router();

/**
 * 校验 JWT Token 并提取用户
 */
async function verifyToken(token) {
    if (!token) return null;
    const server = UptimeKumaServer.getInstance();
    try {
        const decoded = jwt.verify(token, server.jwtSecret);
        const user = await R.findOne("user", " username = ? AND active = 1 ", [decoded.username]);
        if (user) {
            if (decoded.h === shake256(user.password, SHAKE256_LENGTH)) {
                return user;
            }
        }
    } catch (e) {
        log.warn("api-realtime", `Invalid JWT token: ${e.message}`);
    }
    return null;
}

/**
 * 鉴权中间件
 */
async function authenticateRequest(req, res, next) {
    allowDevAllOrigin(res);

    if (req.method === "OPTIONS") {
        return res.sendStatus(200);
    }

    try {
        if (await Settings.get("disableAuth")) {
            const ownerId = await EmployeeAuthService.getPrimaryOwnerUserId();
            const user = (await R.findOne("user", " id = ? ", [ownerId])) || (await R.findOne("user"));
            if (user) {
                req.user = user;
                req.ownerUserId = ownerId || user.id;
                return next();
            }
        }

        let token = null;
        if (req.headers.authorization && req.headers.authorization.startsWith("Bearer ")) {
            token = req.headers.authorization.substring(7);
        } else if (req.body && req.body.reconnectToken) {
            token = req.body.reconnectToken;
        } else if (req.query && req.query.reconnectToken) {
            token = req.query.reconnectToken;
        }

        const user = await verifyToken(token);
        if (!user) {
            return res.status(401).json({ ok: false, msg: "Unauthorized" });
        }

        req.user = user;
        req.ownerUserId = (await EmployeeAuthService.getPrimaryOwnerUserId()) || user.id;
        next();
    } catch (e) {
        log.error("api-realtime", `Authentication error: ${e.message}`);
        res.status(500).json({ ok: false, msg: e.message });
    }
}

/**
 * 实时同步对账接口
 * POST/GET /api/realtime/reconcile
 * Body/Query: { domain, lastAckSeq, reconnectToken }
 */
router.all("/api/realtime/reconcile", authenticateRequest, async (req, res) => {
    try {
        const domain = req.body.domain || req.query.domain;
        const lastAckSeqRaw = req.body.lastAckSeq || req.query.lastAckSeq;
        const lastAckSeq = lastAckSeqRaw !== undefined ? parseInt(lastAckSeqRaw) : null;

        if (!domain) {
            return res.status(400).json({ ok: false, msg: "Missing parameter 'domain'" });
        }

        const currentSeq = DomainSequence.peek(domain);
        const server = UptimeKumaServer.getInstance();

        // 1. 如果没有上次的序列号，或者序列号格式错误，直接强制全量快照
        const ownerId = req.ownerUserId || req.user.id;
        if (lastAckSeq === null || isNaN(lastAckSeq)) {
            log.info("api-realtime", `Reconciliation: domain='${domain}' has no lastAckSeq. Sending full snapshot.`);
            const rawList = await server.getMonitorJSONList(ownerId);
            const monitorList = EmployeeAuthService.filterMonitorListForActor(rawList, req.user);
            return res.json({
                ok: true,
                fallback: "full_snapshot",
                snapshot: { monitors: monitorList },
                currentSeq
            });
        }

        // 2. 尝试从 DomainSequenceBuffer 滚动窗口拉取 delta 差量事件
        // For non-admin scoped employees, always return a region-filtered snapshot so no cross-region delta leaks
        const actor = EmployeeAuthService.getActorContext(req.user);
        const deltas = actor.role === "admin" ? DomainSequenceBuffer.getDeltas(domain, lastAckSeq, currentSeq) : null;

        if (deltas !== null) {
            log.info("api-realtime", `Reconciliation: domain='${domain}' successfully synchronized ${deltas.length} delta(s). lastAckSeq=${lastAckSeq} currentSeq=${currentSeq}`);
            return res.json({
                ok: true,
                fallback: false,
                deltas,
                currentSeq
            });
        }

        // 3. 差量不可达（被移出窗口/epoch变动/服务器重启），执行全量快照 fallback
        log.warn("api-realtime", `Reconciliation: domain='${domain}' lastAckSeq=${lastAckSeq} is out of sliding window [currentSeq=${currentSeq}]. Reverting to full snapshot.`);
        const rawList = await server.getMonitorJSONList(ownerId);
        const monitorList = EmployeeAuthService.filterMonitorListForActor(rawList, req.user);
        return res.json({
            ok: true,
            fallback: "full_snapshot",
            snapshot: { monitors: monitorList },
            currentSeq
        });

    } catch (e) {
        log.error("api-realtime", `Reconcile endpoint failed: ${e.message}`);
        res.status(500).json({ ok: false, msg: e.message });
    }
});

router.authenticateRequest = authenticateRequest;
router.verifyToken = verifyToken;

module.exports = router;
