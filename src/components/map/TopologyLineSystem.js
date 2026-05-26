import { getStatus } from "../../engine/statusEngine.js";
import { getTheme, getThemeByLevel, THEME_LEVELS } from "../../design/themeSystem.js";
import { patchLinePath } from "../../engine/coordService.js";

function escapeHtml(unsafe) {
    if (unsafe == null) return '';
    return String(unsafe)
        .replace(/&/g, "&amp;").replace(/</g, "&lt;")
        .replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#039;");
}

export class TopologyLineSystem {
    constructor(map, vueInstance) {
        this.map = map;
        this.vue = vueInstance;
        this._lineInstances = {};
        this._desiredLines = new Set();
    }

    prepare() {
        this._desiredLines.clear();
        this._ensureSvgMarkers();
    }

    _destroyInstance(inst) {
        if (inst.base) inst.base.remove();
        if (inst.flow && inst.flow !== inst.base) inst.flow.remove();
        if (inst.ringLayers) inst.ringLayers.forEach(l => l.remove());
        if (inst.vertexLayers) inst.vertexLayers.forEach(l => l.remove());
        if (inst.ghostLayers) inst.ghostLayers.forEach(l => l.remove());
        if (inst.arrowMarker) inst.arrowMarker.remove();
        if (inst.rippleMarker) inst.rippleMarker.remove();
        if (inst.sectorMarker) inst.sectorMarker.remove();
    }

    updateLine(monitor, parentMonitor, linkType, editMode = false) {
        if (!monitor.lat || !monitor.lng || !parentMonitor.lat || !parentMonitor.lng) return;

        const dataLinkType = (monitor.links || {}).data;
        const isWireless = linkType === 'data' && (dataLinkType === 'wireless' || dataLinkType === 'wireless_multi');
        const monitorTheme = getTheme(getStatus(monitor));
        const parentTheme  = getTheme(getStatus(parentMonitor));

        // 优先级：故障 > 维护 > 待部署/告警 > 暂停 > 正常
        // 取两端中"更严重"的那个状态决定线缆颜色
        const levelPriority = {
            [THEME_LEVELS.CRITICAL]:    5,
            [THEME_LEVELS.MAINTENANCE]: 4,
            [THEME_LEVELS.WARNING]:     3,
            [THEME_LEVELS.PENDING]:     3,
            [THEME_LEVELS.PAUSED]:      2,
            [THEME_LEVELS.NORMAL]:      1,
        };
        const monitorPriority = levelPriority[monitorTheme.level] ?? 1;
        const parentPriority  = levelPriority[parentTheme.level]  ?? 1;
        const dominantTheme   = monitorPriority >= parentPriority ? monitorTheme : parentTheme;

        const isCritical    = dominantTheme.level === THEME_LEVELS.CRITICAL;
        const isMaintenance = dominantTheme.level === THEME_LEVELS.MAINTENANCE;
        const isPending     = dominantTheme.level === THEME_LEVELS.PENDING;
        const isWarning     = dominantTheme.level === THEME_LEVELS.WARNING;
        const isPaused      = dominantTheme.level === THEME_LEVELS.PAUSED;

        let energyColor;
        if (isWireless) {
            // 无线链路：在线绿色，离线红色
            if (isCritical)         energyColor = '#ef4444';
            else if (isMaintenance) energyColor = '#22d3ee';
            else if (isPending)     energyColor = '#fb923c';
            else if (isWarning)     energyColor = '#fbbf24';
            else if (isPaused)      energyColor = '#9ca3af';
            else                    energyColor = '#10b981'; // 正常：绿色
        } else {
            energyColor = dominantTheme.flowColor;
        }

        const baseColor = isCritical    ? '#5c1a1a'
                        : isMaintenance ? '#0a3a40'
                        : isPending     ? '#4a2800'
                        : isWarning     ? '#453200'
                        : isPaused      ? '#2a2a2a'
                        : '#2b2b2b';
        const isBroken  = isCritical;

        // ── 路径构建 ──────────────────────────────────────────
        // 开始 (Parent) -> 中间路径 (cablePath) -> 结束 (Monitor)
        const cablePath = Array.isArray(monitor.cablePath) ? monitor.cablePath : [];
        const latlngs   = [[parentMonitor.lat, parentMonitor.lng], ...cablePath, [monitor.lat, monitor.lng]];
        
        const sortedIds = [String(parentMonitor.id), String(monitor.id)].sort();
        const lineKey   = `${sortedIds[0]}-${sortedIds[1]}-${linkType}`;

        this._desiredLines.add(lineKey);
        
        // Store upstream details for RX marker to dynamically position label
        if (isWireless) {
            monitor._upstream_angle = Math.atan2(monitor.lat - parentMonitor.lat, monitor.lng - parentMonitor.lng);
            monitor._upstream_dy = monitor.lat - parentMonitor.lat;
            monitor._upstream_dx = monitor.lng - parentMonitor.lng;
        } else {
            delete monitor._upstream_angle;
            delete monitor._upstream_dy;
            delete monitor._upstream_dx;
        }

        const instance = this._lineInstances[lineKey];

        if (instance) {
            // 脏检查：只有当坐标或路径发生实质性变化时才更新 Leaflet 图层
            const latlngsStr = JSON.stringify(latlngs);
            const needsGeometryUpdate = instance._lastLatLngsStr !== latlngsStr;

            if (needsGeometryUpdate) {
                if (instance.base) instance.base.setLatLngs(latlngs);
                if (instance.flow && instance.flow !== instance.base) instance.flow.setLatLngs(latlngs);
                if (instance.rippleMarker) {
                    instance.rippleMarker.setLatLng({ lat: parentMonitor.lat, lng: parentMonitor.lng });
                }
                if (instance.sectorMarker) {
                    instance.sectorMarker.setLatLng({ lat: parentMonitor.lat, lng: parentMonitor.lng });
                }
                instance._lastLatLngsStr = latlngsStr;
            }

            // 状态变化更新颜色
            if (instance.flowColor !== energyColor || instance.isBroken !== isBroken) {
                if (instance.base) instance.base.setStyle({ color: isWireless ? energyColor : baseColor });
                if (instance.flow) {
                    if (isWireless) {
                        instance.flow.setStyle({
                            color: energyColor,
                            opacity: isBroken ? 0.5 : 0.85,
                            dashArray: isBroken ? '4 8' : '6 6',
                        });
                        const el = instance.flow.getElement();
                        if (el) {
                            el.className.baseVal = isBroken ? 'xnet-link-broken' : 'xnet-wireless-flow';
                        }
                    } else {
                        instance.flow.setStyle({ color: energyColor, dashArray: isBroken ? '6,8' : '8,8', opacity: isBroken ? 0.85 : 1 });
                        if (instance.base) instance.base.setStyle({ color: baseColor });
                        const el = instance.flow.getElement();
                        if (el) { el.classList.toggle('xnet-data-flow', !isBroken); el.classList.toggle('xnet-link-broken', isBroken); }
                    }
                }
                if (isWireless && instance.rippleMarker) {
                    const rippleHtml = `<div class="xnet-tx-ripples ${isBroken ? 'xnet-tx-ripples-broken' : ''}">
                        <div class="xnet-tx-ripple xnet-tx-ripple-0"></div>
                        <div class="xnet-tx-ripple xnet-tx-ripple-1"></div>
                        <div class="xnet-tx-ripple xnet-tx-ripple-2"></div>
                    </div>`;
                    const rippleIcon = window.L.divIcon({
                        className: 'xnet-tx-ripple-container',
                        html: rippleHtml,
                        iconSize: [0, 0],
                        iconAnchor: [0, 0]
                    });
                    instance.rippleMarker.setIcon(rippleIcon);
                }
                instance.flowColor = energyColor;
                instance.isBroken  = isBroken;
            }

            if (isWireless) {
                this._renderSectorBeam(instance, latlngs);
                this._updateLineMarkerEnd(instance);
            }

            // 编辑模式控制
            if (editMode && !isWireless) {
                this._renderEditHandles(instance, monitor, latlngs, parentMonitor, linkType);
            } else {
                this._clearEditHandles(instance);
            }
            return;
        }

        // ── 构建 Popup ────────────────────────────────────────────────
        const dataStr   = (monitor.links || {}).data;
        const dataName  = dataStr  ? (this.vue.$te(dataStr)  ? this.vue.$t(dataStr)  : dataStr)  : (this.vue.$t('none')  || 'None');
        const powerStr  = (monitor.links || {}).power;
        const powerName = powerStr ? (this.vue.$te(powerStr) ? this.vue.$t(powerStr) : powerStr) : (this.vue.$t('none')  || 'None');
        const linkIcon  = isWireless ? '📡' : '🔌';
        const linkLabel = isWireless ? (this.vue.$t('wireless_link') || 'Wireless Link') : (this.vue.$t('data_link') || 'Data Link');
        const popupHtml = `<div style="padding:2px 4px;font-size:12px;font-family:sans-serif;">
            <div style="font-weight:bold;margin-bottom:4px;">${linkIcon} ${escapeHtml(linkLabel)}: <span style="color:${isWireless?'#22d3ee':'#009ef7'}">${escapeHtml(dataName)}</span></div>
            <div style="font-weight:bold;margin-bottom:6px;">⚡ ${this.vue.$t('power_link')||'Power Link'}: <span style="color:#dc3545">${escapeHtml(powerName)}</span></div>
            <div style="color:#555;">↑ ${escapeHtml(parentMonitor.name)}</div>
            <div style="color:#555;">↓ ${escapeHtml(monitor.name)}</div>
        </div>`;

        if (isWireless) {
            // ── 细基线（引导线）────────────────────────────────────────
            const baseLine = window.L.polyline(latlngs, {
                color: energyColor, weight: 1.5, opacity: 0.15, dashArray: '4 10',
            }).bindPopup(popupHtml, { className: 'xnet-line-popup' }).addTo(this.map);

            // ── 流动/动画/虚线层 ──
            const flowLine = window.L.polyline(latlngs, {
                color: energyColor, weight: 1.5,
                opacity: isBroken ? 0.5 : 0.85,
                dashArray: isBroken ? '4 8' : '6 6',
                className: isBroken ? 'xnet-link-broken' : 'xnet-wireless-flow',
            }).bindPopup(popupHtml, { className: 'xnet-line-popup' }).addTo(this.map);

            // ── 涟漪环 ──
            const rippleHtml = `<div class="xnet-tx-ripples ${isBroken ? 'xnet-tx-ripples-broken' : ''}">
                <div class="xnet-tx-ripple xnet-tx-ripple-0"></div>
                <div class="xnet-tx-ripple xnet-tx-ripple-1"></div>
                <div class="xnet-tx-ripple xnet-tx-ripple-2"></div>
            </div>`;
            const rippleIcon = window.L.divIcon({
                className: 'xnet-tx-ripple-container',
                html: rippleHtml,
                iconSize: [0, 0],
                iconAnchor: [0, 0]
            });
            const rippleMarker = window.L.marker({ lat: parentMonitor.lat, lng: parentMonitor.lng }, { icon: rippleIcon, interactive: false }).addTo(this.map);

            this._lineInstances[lineKey] = { base: baseLine, flow: flowLine, rippleMarker, sectorMarker: null, flowColor: energyColor, isBroken, isWireless: true, lineKey };
            this._renderSectorBeam(this._lineInstances[lineKey], latlngs);
            this._updateLineMarkerEnd(this._lineInstances[lineKey]);
        } else {
            // ── 有线：基底 + 流动层 ────────────────────────────────────
            const baseLine = window.L.polyline(latlngs, {
                color: baseColor, weight: 2, opacity: 0.85, dashArray: '',
            }).bindPopup(popupHtml, { className: 'xnet-line-popup' }).addTo(this.map);

            const flowLine = window.L.polyline(latlngs, {
                color: energyColor, weight: 2,
                opacity: isBroken ? 0.85 : 1,
                dashArray: isBroken ? '6,8' : '8,8',
                className: isBroken ? 'xnet-link-broken' : 'xnet-data-flow',
            }).bindPopup(popupHtml, { className: 'xnet-line-popup' }).addTo(this.map);

            const newInst = { base: baseLine, flow: flowLine, ringLayers: null, vertexLayers: [], ghostLayers: [], flowColor: energyColor, isBroken, isWireless: false };
            this._lineInstances[lineKey] = newInst;

            if (editMode) {
                this._renderEditHandles(newInst, monitor, latlngs, parentMonitor, linkType);
            }
        }
    }

    // ── 内部：渲染编辑手柄 ───────────────────────────────────────
    _renderEditHandles(inst, monitor, latlngs, parentMonitor, linkType) {
        this._clearEditHandles(inst);

        const L = window.L;
        const currentPath = Array.isArray(monitor.cablePath) ? [...monitor.cablePath] : [];

        // 内部工具：根据当前的 parent, path, monitor 重新计算 latlngs 并更新线缆
        const refreshLineGeometry = (tempPath) => {
            const newLatlngs = [latlngs[0], ...tempPath, latlngs[latlngs.length - 1]];
            if (inst.base) inst.base.setLatLngs(newLatlngs);
            if (inst.flow && inst.flow !== inst.base) inst.flow.setLatLngs(newLatlngs);
            return newLatlngs;
        };

        const savePath = async (newPath) => {
            const oldPath = [...monitor.cablePath];
            try {
                // [FIX] 使用 REST API 代理写入线缆路径，避免状态页 Socket 认证失败
                await patchLinePath(monitor.id, newPath);
                
                // 更新本地数据并刷新视觉层
                monitor.cablePath = newPath;
                this.updateLine(monitor, parentMonitor, linkType, true);
                if (this.vue.$root.toastSuccess) {
                    this.vue.$root.toastSuccess("线缆路径已保存 ✓");
                }
            } catch (err) {
                console.error('[TopologyLineSystem] patchLinePath failed, rolling back:', err);
                monitor.cablePath = oldPath;
                refreshLineGeometry(oldPath);
                this.updateLine(monitor, parentMonitor, linkType, true);
                if (this.vue.$root.toastError) {
                    this.vue.$root.toastError(`线缆路径保存失败: ${err.message}`);
                }
            }
        };

        // 1. 渲染顶点手柄 (只针对中间路径点)
        currentPath.forEach((pt, idx) => {
            const handleIcon = L.divIcon({
                className: 'xnet-path-handle',
                html: '<div style="width:10px;height:10px;background:#009ef7;border:2px solid white;border-radius:50%;box-shadow:0 0 5px rgba(0,0,0,0.5);"></div>',
                iconSize: [10, 10],
                iconAnchor: [5, 5]
            });

            const handle = L.marker(pt, {
                icon: handleIcon, draggable: true, zIndexOffset: 1000
            }).addTo(this.map);

            handle.on('drag', (e) => {
                const pos = e.target.getLatLng();
                const tempPath = [...currentPath];
                tempPath[idx] = [pos.lat, pos.lng];
                refreshLineGeometry(tempPath);
            });

            handle.on('dragend', (e) => {
                const pos = e.target.getLatLng();
                currentPath[idx] = [parseFloat(pos.lat.toFixed(6)), parseFloat(pos.lng.toFixed(6))];
                savePath(currentPath);
            });

            handle.on('contextmenu', (e) => {
                L.DomEvent.stopPropagation(e);
                currentPath.splice(idx, 1);
                savePath(currentPath);
            });

            inst.vertexLayers.push(handle);
        });

        // 2. 渲染中点虚影手柄 (用于新增顶点)
        for (let i = 0; i < latlngs.length - 1; i++) {
            const p1 = latlngs[i];
            const p2 = latlngs[i+1];
            const mid = [(p1[0] + p2[0]) / 2, (p1[1] + p2[1]) / 2];

            const ghostIcon = L.divIcon({
                className: 'xnet-path-ghost-handle',
                html: '<div style="width:8px;height:8px;background:#009ef7;border:1px solid white;border-radius:50%;opacity:0.5;box-shadow:0 0 3px rgba(0,0,0,0.3);"></div>',
                iconSize: [8, 8],
                iconAnchor: [4, 4]
            });

            const ghost = L.marker(mid, {
                icon: ghostIcon, draggable: true, zIndexOffset: 900
            }).addTo(this.map);

            ghost.on('drag', (e) => {
                const pos = e.target.getLatLng();
                const tempPath = [...currentPath];
                tempPath.splice(i, 0, [pos.lat, pos.lng]);
                refreshLineGeometry(tempPath);
            });

            ghost.on('dragstart', () => {
                const el = ghost.getElement();
                if (el) el.style.opacity = '1';
            });

            ghost.on('dragend', (e) => {
                const pos = e.target.getLatLng();
                const newPt = [parseFloat(pos.lat.toFixed(6)), parseFloat(pos.lng.toFixed(6))];
                currentPath.splice(i, 0, newPt);
                savePath(currentPath);
            });

            inst.ghostLayers.push(ghost);
        }
    }

    _clearEditHandles(inst) {
        if (inst.vertexLayers) {
            inst.vertexLayers.forEach(l => l.remove());
            inst.vertexLayers = [];
        }
        if (inst.ghostLayers) {
            inst.ghostLayers.forEach(l => l.remove());
            inst.ghostLayers = [];
        }
    }

    renderAllLines(monitorArray, editMode = false) {
        this.prepare();

        const idMap = new Map();
        for (const m of monitorArray) idMap.set(m.id, m);

        for (const m of monitorArray) {
            if (!m.upstream) continue;

            if (m.upstream.dataId) {
                const parent = idMap.get(m.upstream.dataId);
                if (parent && parent.lat && parent.lng) {
                    this.updateLine(m, parent, 'data', editMode);
                }
            }
            if (m.upstream.powerId) {
                const powerParent = idMap.get(m.upstream.powerId);
                if (powerParent && powerParent.lat && powerParent.lng) {
                    this.updateLine(m, powerParent, 'power', editMode);
                }
            }
        }

        this.cleanup();
    }

    cleanup() {
        Object.keys(this._lineInstances).forEach(key => {
            if (!this._desiredLines.has(key)) {
                this._destroyInstance(this._lineInstances[key]);
                delete this._lineInstances[key];
            }
        });
    }

    // ═══════════════════════════════════════════════════════════════════════
    // [Phase 3] 增量线缆更新 API
    // updateSingleDeviceLines() 复用已有的 updateLine() 脏检查机制，
    // 仅处理与指定设备相关的线缆，不调用 renderAllLines()，不重建其他线缆。
    // ═══════════════════════════════════════════════════════════════════════

    /**
     * 单设备线缆增量更新。
     * 找出所有以 deviceId 为端点的线缆，仅对其调用 updateLine()。
     * updateLine() 内部已有 _lastLatLngsStr 脏检查，坐标/状态无变化时不重绘。
     *
     * @param {string}  deviceId   - 需要更新的设备 ID（字符串）
     * @param {object}  deviceData - 该设备的最新数据（来自 monitorList）
     * @param {Map}     [idMap]    - 可选：全量 id→monitor 映射。若不传，则从 _buildIdMap 重建
     * @param {boolean} [editMode=false]
     * @returns {number} 更新的线缆数量（0 表示该设备没有线缆，或数据不完整）
     */
    updateSingleDeviceLines(deviceId, deviceData, idMap = null, editMode = false) {
        if (!deviceData || !deviceData.lat || !deviceData.lng) return 0;
        if (!deviceData.upstream && !this._hasDownstreamOf(String(deviceId))) return 0;

        const id = String(deviceId);
        let updatedCount = 0;

        // 若调用方未提供 idMap，从现有 _lineInstances 的 key 中无法还原完整设备数据。
        // 此处通过传入 idMap 来避免 O(N) 遍历，未传时降级为只更新上游线缆（上游信息在设备数据中）。
        const resolveDevice = idMap
            ? (did) => idMap.get(Number(did)) || idMap.get(String(did))
            : () => null;

        // ① 更新「deviceId 作为下游」的线缆（设备自身的上游连接）
        if (deviceData.upstream) {
            if (deviceData.upstream.dataId) {
                const parent = resolveDevice(deviceData.upstream.dataId);
                if (parent && parent.lat && parent.lng) {
                    // 将目标 lineKey 加入 _desiredLines，防止下次 cleanup() 误删
                    const sortedIds = [String(parent.id), id].sort();
                    this._desiredLines.add(`${sortedIds[0]}-${sortedIds[1]}-data`);
                    this.updateLine(deviceData, parent, 'data', editMode);
                    updatedCount++;
                }
            }
            if (deviceData.upstream.powerId) {
                const powerParent = resolveDevice(deviceData.upstream.powerId);
                if (powerParent && powerParent.lat && powerParent.lng) {
                    const sortedIds = [String(powerParent.id), id].sort();
                    this._desiredLines.add(`${sortedIds[0]}-${sortedIds[1]}-power`);
                    this.updateLine(deviceData, powerParent, 'power', editMode);
                    updatedCount++;
                }
            }
        }

        // ② 更新「deviceId 作为上游（parent）」的线缆
        // 遍历现有 _lineInstances，找出以 deviceId 为父端的线缆，用已有实例数据局部更新
        const idStr = id;
        for (const [lineKey, inst] of Object.entries(this._lineInstances)) {
            // lineKey 格式: "{smallerId}-{largerId}-{type}"
            // 检查 deviceId 是否是该线缆的一端
            const parts = lineKey.split('-');
            if (parts.length < 3) continue;
            const type = parts[parts.length - 1];
            const endA = parts[0];
            const endB = parts.slice(1, -1).join('-'); // 处理 id 本身含 "-" 的边缘情况

            const involvesDevice = (endA === idStr || endB === idStr);
            if (!involvesDevice) continue;

            // 使用 idMap 找到另一端设备数据，进行局部更新
            if (idMap) {
                const otherId = endA === idStr ? endB : endA;
                const otherDevice = resolveDevice(otherId);
                if (!otherDevice || !otherDevice.lat || !otherDevice.lng) continue;

                // 判断 deviceId 是上游还是下游
                const monitor = (String(otherDevice.upstream?.dataId) === idStr ||
                                 String(otherDevice.upstream?.powerId) === idStr)
                    ? otherDevice   // deviceId 是 parent
                    : deviceData;   // deviceId 是 monitor
                const parent  = monitor === otherDevice ? deviceData : otherDevice;

                if (monitor.lat && monitor.lng && parent.lat && parent.lng) {
                    this._desiredLines.add(lineKey);
                    this.updateLine(monitor, parent, type, editMode);
                    updatedCount++;
                }
            } else {
                // 没有 idMap：只能对已存在的 instance 做样式更新（不能重算路径端点）
                // 仅当坐标确实变化时，通过直接操作 polyline 更新
                // 这是降级路径，不如传 idMap 精准
                if (inst.base && deviceData.lat && deviceData.lng) {
                    const currentLls = inst.base.getLatLngs?.();
                    if (currentLls && currentLls.length > 0) {
                        // 无法精确重建，跳过（调用方应传入 idMap 以获得精准更新）
                    }
                }
            }
        }

        return updatedCount;
    }

    /**
     * 检查是否存在以 deviceId 为上游（parent）的线缆。
     * @private
     */
    _hasDownstreamOf(deviceId) {
        const idStr = String(deviceId);
        return Object.keys(this._lineInstances).some(key => {
            const parts = key.split('-');
            return parts[0] === idStr || (parts.length >= 3 && parts.slice(1, -1).join('-') === idStr);
        });
    }

    /**
     * 返回当前所有线缆的 key 列表（供 CableRegistry 审计使用）。
     * @returns {string[]}
     */
    getCableKeys() {
        return Object.keys(this._lineInstances);
    }

    destroy() {
        Object.values(this._lineInstances).forEach(inst => this._destroyInstance(inst));
        this._lineInstances = {};
        this._desiredLines.clear();
    }

    _ensureSvgMarkers() {
        if (!this.map) return;
        
        let renderer = this.map._renderer;
        if (!renderer && this.map.getRenderer) {
            const container = this.map.getContainer();
            const svgEl = container.querySelector('svg');
            if (svgEl) {
                let defs = svgEl.querySelector('defs');
                if (!defs) {
                    defs = document.createElementNS('http://www.w3.org/2000/svg', 'defs');
                    svgEl.insertBefore(defs, svgEl.firstChild);
                }
                this._injectDefs(defs);
            }
            return;
        }
        
        if (renderer && renderer._defs) {
            this._injectDefs(renderer._defs);
        }
    }

    _injectDefs(defs) {
        const colors = {
            'online': '#10b981',       // Green
            'critical': '#ef4444',     // Red
            'warning': '#fbbf24',      // Yellow
            'pending': '#fb923c',      // Orange
            'maintenance': '#22d3ee',  // Cyan
            'paused': '#9ca3af'        // Gray
        };
        
        for (const [key, color] of Object.entries(colors)) {
            const markerId = `xnet-arrow-${key}`;
            let markerEl = defs.querySelector(`#${markerId}`);
            if (!markerEl) {
                markerEl = document.createElementNS('http://www.w3.org/2000/svg', 'marker');
                markerEl.setAttribute('id', markerId);
                markerEl.setAttribute('viewBox', '0 0 10 10');
                markerEl.setAttribute('refX', '24');
                markerEl.setAttribute('refY', '5');
                markerEl.setAttribute('markerWidth', '7.5');
                markerEl.setAttribute('markerHeight', '7.5');
                markerEl.setAttribute('markerUnits', 'userSpaceOnUse');
                markerEl.setAttribute('orient', 'auto-start-reverse');
                
                const pathEl = document.createElementNS('http://www.w3.org/2000/svg', 'path');
                pathEl.setAttribute('d', 'M 1 2 L 7 5 L 1 8 Z');
                pathEl.setAttribute('fill', color);
                pathEl.setAttribute('opacity', '0.85');
                
                markerEl.appendChild(pathEl);
                defs.appendChild(markerEl);
            }
        }
    }

    _getStatusKey(color) {
        if (color === '#ef4444') return 'critical';
        if (color === '#22d3ee') return 'maintenance';
        if (color === '#fb923c') return 'pending';
        if (color === '#fbbf24') return 'warning';
        if (color === '#9ca3af') return 'paused';
        return 'online';
    }

    _updateLineMarkerEnd(instance) {
        if (!instance.isWireless || !instance.flow) return;
        this._ensureSvgMarkers();
        const el = instance.flow.getElement();
        if (el) {
            const statusKey = this._getStatusKey(instance.flowColor);
            el.setAttribute('marker-end', `url(#xnet-arrow-${statusKey})`);
        } else {
            instance.flow.once('add', () => {
                const innerEl = instance.flow.getElement();
                if (innerEl) {
                    const statusKey = this._getStatusKey(instance.flowColor);
                    innerEl.setAttribute('marker-end', `url(#xnet-arrow-${statusKey})`);
                }
            });
        }
    }

    _renderSectorBeam(inst, latlngs) {
        if (latlngs.length < 2) return;
        const L = window.L;
        const map = this.map;
        
        // Remove sector if link is broken
        if (inst.isBroken) {
            if (inst.sectorMarker) {
                inst.sectorMarker.remove();
                inst.sectorMarker = null;
            }
            return;
        }

        const p1 = map.project(latlngs[0]);
        const p2 = map.project(latlngs[latlngs.length - 1]);
        const angle = Math.atan2(p2.y - p1.y, p2.x - p1.x) * (180 / Math.PI);
        
        const sectorHtml = `<div class="xnet-sector-beam-wrapper" style="transform: rotate(${angle}deg); transform-origin: 0px 100px; width: 200px; height: 200px; pointer-events: none;">
            <svg width="200" height="200" viewBox="0 0 200 200" style="overflow: visible; pointer-events: none;">
                <defs>
                    <radialGradient id="xnet-sector-grad-${inst.lineKey}" cx="0%" cy="50%" r="100%">
                        <stop offset="0%" stop-color="#06b6d4" stop-opacity="0.22" />
                        <stop offset="40%" stop-color="#0891b2" stop-opacity="0.10" />
                        <stop offset="100%" stop-color="#0891b2" stop-opacity="0" />
                    </radialGradient>
                </defs>
                <path d="M 0 100 L 169.1 38.4 A 180 180 0 0 1 169.1 161.6 Z" fill="url(#xnet-sector-grad-${inst.lineKey})" />
            </svg>
        </div>`;

        if (!inst.sectorMarker) {
            const icon = L.divIcon({
                className: 'xnet-sector-beam-container',
                html: sectorHtml,
                iconSize: [0, 0],
                iconAnchor: [0, 100]
            });
            inst.sectorMarker = L.marker(latlngs[0], { icon, interactive: false }).addTo(map);
        } else {
            const icon = L.divIcon({
                className: 'xnet-sector-beam-container',
                html: sectorHtml,
                iconSize: [0, 0],
                iconAnchor: [0, 100]
            });
            inst.sectorMarker.setLatLng(latlngs[0]);
            inst.sectorMarker.setIcon(icon);
        }
    }
}
