/**
 * RedisManager.js
 * ============================================================
 * X-NET EMS — 分布式 Redis 连接管理器 (Distributed Redis Manager)
 *
 * 职责：
 *   - 集中式管理 Redis pub/sub 连接生命周期
 *   - 支持基于 process.env.REDIS_URL 的自动连接与失败容灾
 *   - 当 Redis 不可用或未配置时，自动、无缝降级到本地模式 (localFallbackMode)
 *   - 自动生成系统唯一的 nodeId，用于过滤自发布事件以防止循环调用
 *   - 为 EventBus 和 Socket.io 共享相同的 Redis 连接通道
 */

const redis = require("redis");
const { log } = require("../../src/util");

// 随机生成当前 Node 实例的唯一标识
const _nodeId = `xnet-node-${Math.random().toString(36).slice(2, 11)}-${Date.now().toString(36)}`;

let _pubClient = null;
let _subClient = null;
let _isActive = false;
let _fallbackMode = true;

class RedisManager {

    /**
     * 当前节点的唯一 ID
     * @returns {string}
     */
    static get nodeId() {
        return _nodeId;
    }

    /**
     * 获取 Redis 是否处于激活工作状态
     * @returns {boolean}
     */
    static isRedisActive() {
        return _isActive && !_fallbackMode;
    }

    /**
     * 获取 Redis Publish 客户端
     * @returns {object|null}
     */
    static getPubClient() {
        return _pubClient;
    }

    /**
     * 获取 Redis Subscribe 客户端
     * @returns {object|null}
     */
    static getSubClient() {
        return _subClient;
    }

    /**
     * 初始化 Redis 连接
     * @param {string} [redisUrl] - 自定义 Redis 连接串，为空时默认使用 process.env.REDIS_URL
     * @returns {Promise<boolean>} 是否连接成功
     */
    static async init(redisUrl = null) {
        const url = redisUrl || process.env.REDIS_URL;

        if (!url) {
            log.info("RedisManager", "REDIS_URL is not set. Operating in pure process-local mode.");
            _fallbackMode = true;
            _isActive = false;
            return false;
        }

        log.info("RedisManager", `Initializing Redis connection with URL: ${url}`);

        try {
            // 1. 创建 Redis 客户端
            _pubClient = redis.createClient({ url });
            _subClient = _pubClient.duplicate();

            // 2. 绑定事件处理，防止 unhandled exception 崩溃
            const setupEventHandlers = (client, label) => {
                client.on("error", (err) => {
                    log.warn("RedisManager", `[${label}] Redis error occurred: ${err.message}`);
                    // 异常不崩溃进程，等待内置 auto-reconnect 机制重连
                });
                client.on("connect", () => {
                    log.info("RedisManager", `[${label}] Redis client connected.`);
                });
                client.on("ready", () => {
                    log.info("RedisManager", `[${label}] Redis client ready to accept commands.`);
                });
                client.on("end", () => {
                    log.warn("RedisManager", `[${label}] Redis client connection closed.`);
                });
            };

            setupEventHandlers(_pubClient, "PUB");
            setupEventHandlers(_subClient, "SUB");

            // 3. 执行异步连接
            await Promise.all([
                _pubClient.connect(),
                _subClient.connect()
            ]);

            _isActive = true;
            _fallbackMode = false;
            log.info("RedisManager", `Redis initialized successfully. NodeId: ${_nodeId}`);
            return true;
        } catch (e) {
            log.error("RedisManager", `Failed to establish Redis connection: ${e.message}. Falling back to local mode.`);
            _fallbackMode = true;
            _isActive = false;

            // 确保释放任何半开启的连接引用
            try {
                if (_pubClient) _pubClient.disconnect();
                if (_subClient) _subClient.disconnect();
            } catch (err) {
                // ignore close error
            }

            _pubClient = null;
            _subClient = null;
            return false;
        }
    }

    /**
     * 优雅关闭 Redis 连接
     */
    static async close() {
        log.info("RedisManager", "Closing Redis connections...");
        _isActive = false;
        _fallbackMode = true;

        try {
            const promises = [];
            if (_pubClient && _pubClient.isOpen) {
                promises.push(_pubClient.quit());
            }
            if (_subClient && _subClient.isOpen) {
                promises.push(_subClient.quit());
            }
            await Promise.all(promises);
            log.info("RedisManager", "Redis connections closed cleanly.");
        } catch (e) {
            log.warn("RedisManager", `Error while quitting Redis clients: ${e.message}`);
            // 强行断开
            try {
                if (_pubClient) _pubClient.disconnect();
                if (_subClient) _subClient.disconnect();
            } catch (err) {}
        } finally {
            _pubClient = null;
            _subClient = null;
        }
    }
}

module.exports = RedisManager;
