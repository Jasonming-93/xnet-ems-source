/**
 * RedisTransport.js
 * ============================================================
 * X-NET EMS — EventBus 分布式 Redis 传输层提取
 */
const { log } = require("../../../src/util");
const RedisManager = require("../RedisManager");

class RedisTransport {
    /**
     * 初始化 Redis 传输层。
     */
    static initRedisTransport(emitLocalFn) {
        if (RedisManager.isRedisActive()) {
            try {
                const subClient = RedisManager.getSubClient();
                subClient.subscribe("xnet:events", (message) => {
                    RedisTransport._handleRedisMessage(message, emitLocalFn);
                });
                log.info("EventBus", "Distributed Redis Pub/Sub Transport initialized on channel 'xnet:events'.");
            } catch (e) {
                log.error("EventBus", `Failed to initialize Redis Transport subscription: ${e.message}`);
            }
        } else {
            log.info("EventBus", "Redis is inactive. EventBus is running in process-local mode.");
        }
    }

    /**
     * 处理从 Redis 接收到的跨节点广播事件
     * @private
     */
    static _handleRedisMessage(message, emitLocalFn) {
        try {
            const data = JSON.parse(message);
            const { event, payload, senderNodeId } = data;

            // 过滤来自本节点的发布事件，防止重复执行
            if (senderNodeId === RedisManager.nodeId) {
                return;
            }

            log.debug("EventBus", `[Redis Sub] Received remote event='${event}' senderNodeId=${senderNodeId} traceId=${payload?._traceId}`);
            
            // 标记为远程触发事件，供特殊 listener 审计
            payload._remote = true;

            // 在当前节点触发 local listeners
            emitLocalFn(event, payload);
        } catch (e) {
            log.error("EventBus", `[Redis Sub] Error parsing or emitting remote event: ${e.message}`);
        }
    }

    /**
     * 跨实例发布事件（如果 Redis 激活则发布到 Redis）
     * @private
     */
    static publishDistributed(event, enrichedPayload) {
        if (RedisManager.isRedisActive()) {
            const message = JSON.stringify({
                event,
                payload: enrichedPayload,
                senderNodeId: RedisManager.nodeId
            });

            RedisManager.getPubClient().publish("xnet:events", message).catch((e) => {
                log.error("EventBus", `[Redis Pub] Failed to publish event '${event}' to Redis: ${e.message}`);
            });
        }
    }
}

module.exports = RedisTransport;
