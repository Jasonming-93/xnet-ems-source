/**
 * MemoryStabilityMonitor.js
 * ═══════════════════════════════════════════════════════════════
 * X-NET EMS — Phase 4: 内存与对象泄漏监控
 *
 * 职责：
 *   - 定期采集 MarkerRegistry, CableRegistry 的大小
 *   - 如果支持，采集 window.performance.memory (Heap) 的趋势
 *   - 发现 24 小时或长周期的单调递增（Leak）并发出警告
 *
 * @module MemoryStabilityMonitor
 */

import { MarkerRegistry } from "./MarkerRegistry.js";

function createMemoryStabilityMonitor() {
    const _samples = [];
    const MAX_SAMPLES = 60 * 24; // 采样一天 (每分钟一个点)
    let _timer = null;

    function _takeSample() {
        const sample = {
            ts: Date.now(),
            markerCount: MarkerRegistry.size,
            cableCount: 0, // 可以通过全局挂载的 lineSystem 查，或者暂留 0
            heapUsedMb: 0,
        };

        if (window.performance && window.performance.memory) {
            sample.heapUsedMb = Math.round(window.performance.memory.usedJSHeapSize / 1024 / 1024);
        }

        // 尝试获取线缆数
        if (window.__XNET_DEBUG__ && window._xnetMapRef && window._xnetMapRef.lineSystem) {
            sample.cableCount = window._xnetMapRef.lineSystem.getCableKeys().length;
        }

        _samples.push(sample);
        if (_samples.length > MAX_SAMPLES) {
            _samples.shift();
        }

        // 简单的泄漏检测：如果连续 5 个样本都在增长
        if (_samples.length >= 5) {
            const recent = _samples.slice(-5);
            let leaking = true;
            for (let i = 1; i < recent.length; i++) {
                if (recent[i].markerCount <= recent[i - 1].markerCount) {
                    leaking = false;
                    break;
                }
            }
            if (leaking && recent[4].markerCount > recent[0].markerCount) {
                console.warn(`[MemoryStabilityMonitor] ⚠️ 警告：检测到 MarkerRegistry 持续增长，可能存在泄漏！当前大小: ${sample.markerCount}`);
            }
        }
    }

    return {
        start() {
            if (_timer) return;
            _takeSample();
            _timer = setInterval(_takeSample, 60_000); // 1 分钟采样一次
        },
        stop() {
            if (_timer) { clearInterval(_timer); _timer = null; }
        },
        get stats() {
            const current = _samples.length > 0 ? _samples[_samples.length - 1] : null;
            return {
                samplesCount: _samples.length,
                currentMarkerCount: current ? current.markerCount : 0,
                currentCableCount: current ? current.cableCount : 0,
                currentHeapMb: current ? current.heapUsedMb : 0,
            };
        },
        getTrend() {
            return [..._samples];
        }
    };
}

export const MemoryStabilityMonitor = createMemoryStabilityMonitor();
