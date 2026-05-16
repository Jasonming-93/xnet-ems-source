/**
 * ProductionLogger.js
 * ═══════════════════════════════════════════════════════════════
 * X-NET EMS — Phase 6: 结构化生产级日志
 */

function createProductionLogger() {
    const _logs = [];
    const MAX_MEMORY_LOGS = 1000;

    const LogLevels = { DEBUG: 0, INFO: 1, WARN: 2, ERROR: 3, FATAL: 4 };
    let _currentLevel = LogLevels.INFO;

    function _safeStringify(obj) {
        try {
            return JSON.stringify(obj, (key, value) => {
                if (typeof value === "function") return "[Function]";
                if (value instanceof HTMLElement) return "[HTMLElement]";
                return value;
            });
        } catch (e) {
            return "[Unserializable Object]";
        }
    }

    function _log(level, category, message, meta = {}) {
        if (LogLevels[level] < _currentLevel) return;

        const entry = {
            ts: new Date().toISOString(),
            level,
            category, // WS, Render, Asset, Fallback, System
            message,
            meta: _safeStringify(meta)
        };

        _logs.push(entry);
        if (_logs.length > MAX_MEMORY_LOGS) {
            _logs.shift(); // 防止前端 OOM
        }

        const colorMap = {
            DEBUG: "color:gray",
            INFO: "color:blue",
            WARN: "color:orange",
            ERROR: "color:red; font-weight:bold",
            FATAL: "color:white; background:red; font-weight:bold"
        };

        if (LogLevels[level] >= LogLevels.WARN) {
            console.warn(`%c[${entry.ts}] [${category}] ${message}`, colorMap[level], meta);
        } else {
            console.log(`%c[${entry.ts}] [${category}] ${message}`, colorMap[level], meta);
        }
    }

    return {
        setLevel(levelStr) {
            const up = levelStr.toUpperCase();
            if (LogLevels[up] !== undefined) _currentLevel = LogLevels[up];
        },
        debug: (cat, msg, meta) => _log("DEBUG", cat, msg, meta),
        info:  (cat, msg, meta) => _log("INFO", cat, msg, meta),
        warn:  (cat, msg, meta) => _log("WARN", cat, msg, meta),
        error: (cat, msg, meta) => _log("ERROR", cat, msg, meta),
        fatal: (cat, msg, meta) => _log("FATAL", cat, msg, meta),
        
        exportLogs() {
            return [..._logs];
        }
    };
}

export const ProductionLogger = createProductionLogger();
