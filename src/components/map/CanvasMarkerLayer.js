import { SpatialIndex } from './spatialIndex.js';
import { getStatus } from '../../engine/statusEngine.js';
import { getTheme, THEME_LEVELS } from '../../design/themeSystem.js';

/**
 * CanvasMarkerLayer.js
 * ═══════════════════════════════════════════════════════════════
 * X-NET EMS — 原生 Canvas 渲染引擎 (支持 10K+ 节点)
 * 视觉对齐说明：1:1 还原 IconFactory.js 的 15x20 V-tail Pin 风格
 */

// ─── 绘制工具 ───────────────────────────────────────────────

/** 绘制设备名称标签（1:1 还原 IconFactory 的样式：半透明黑底 + 描边） */
function drawLabel(ctx, x, y, name, align = 'center') {
    if (!name) return;
    
    // 1:1 还原 IconFactory 的 IP 缩写逻辑
    let displayName = name;
    const ipMatch = displayName.match(/^(\d{1,3}\.){3}(\d{1,3})$/);
    if (ipMatch) displayName = `IP:${ipMatch[2]}`;
    
    // 预估文本宽度
    ctx.font = '800 11px sans-serif';
    const metrics = ctx.measureText(displayName);
    const textWidth = metrics.width;
    const paddingX = 5;
    const paddingY = 2;
    const rectWidth = textWidth + paddingX * 2;
    const rectHeight = 11 + paddingY * 2;

    ctx.save();
    
    // 绘制圆角背景盒
    ctx.fillStyle = 'rgba(0,0,0,0.65)';
    let rx, ry;
    if (align === 'left') {
        rx = x;
        ry = y - rectHeight / 2;
    } else if (align === 'right') {
        rx = x - rectWidth;
        ry = y - rectHeight / 2;
    } else { // center
        rx = x - rectWidth / 2;
        ry = y - rectHeight;
    }
    
    ctx.beginPath();
    ctx.roundRect(rx, ry, rectWidth, rectHeight, 4);
    ctx.fill();
    
    // 绘制边框
    ctx.strokeStyle = 'rgba(255,255,255,0.15)';
    ctx.lineWidth = 1;
    ctx.stroke();

    // 绘制文字描边
    ctx.textAlign = align;
    ctx.textBaseline = 'middle';
    ctx.shadowColor = 'rgba(0,0,0,0.8)';
    ctx.shadowBlur = 2;
    ctx.shadowOffsetY = 1;
    
    ctx.fillStyle = '#ffffff';
    let tx;
    if (align === 'left') tx = x + paddingX;
    else if (align === 'right') tx = x - paddingX;
    else tx = x;
    
    ctx.fillText(displayName, tx, ry + rectHeight / 2 + 0.5);
    
    ctx.restore();
}

/** 
 * 绘制标准 15x20 水滴 Pin 轮廓 (对齐 IconFactory L32 路径) 
 * M 7.5 19.5 L 1.7 10.9 A 7 7 0 1 1 13.3 10.9 Z
 */
function drawPinBase(ctx, x, y, color) {
    const R = 7;
    const cy = y - 12.5; // 圆心 y (针尖在 19.5, 圆心在 7)
    
    ctx.save();
    
    // Drop Shadow
    ctx.shadowColor = 'rgba(0,0,0,0.5)';
    ctx.shadowBlur = 3;
    ctx.shadowOffsetY = 1;

    ctx.beginPath();
    // 由于坐标偏移，我们需要平移路径
    // 原路径以 (0,0) 为左上角，(7.5, 19.5) 为针尖
    // 现在 (x, y) 为针尖，所以偏移量是 (x - 7.5, y - 19.5)
    const ox = x - 7.5;
    const oy = y - 19.5;

    ctx.moveTo(7.5 + ox, 19.5 + oy); // 针尖
    ctx.lineTo(1.7 + ox, 10.9 + oy); // 左侧切点
    // A 7 7 0 1 1 13.3 10.9
    // 圆心是 (7.5, 7.0)，起始角是左下切点角度
    ctx.arc(7.5 + ox, 7.0 + oy, R, Math.PI * 0.688, Math.PI * 0.312, false);
    ctx.closePath();

    ctx.fillStyle = color;
    ctx.fill();

    // 描边 (白色 1px)
    ctx.shadowColor = 'transparent';
    ctx.strokeStyle = 'rgba(255,255,255,0.95)';
    ctx.lineWidth = 1.0;
    ctx.lineJoin = 'round';
    ctx.stroke();

    ctx.restore();
    return cy;
}

/** 绘制 WiFi 符号 (PPPOE/Hotspot) */
function drawWifi(ctx, cx, cy) {
    ctx.save();
    ctx.strokeStyle = 'white';
    ctx.lineCap = 'round';
    
    // 中心点
    ctx.beginPath();
    ctx.arc(cx, cy + 3.2, 1.1, 0, Math.PI * 2);
    ctx.fillStyle = 'white';
    ctx.fill();

    // 三层弧线
    // Layer 1: M 5.3 8.2 Q 7.5 6.5 9.7 8.2
    ctx.beginPath();
    ctx.lineWidth = 1.1;
    ctx.arc(cx, cy + 2.0, 2.5, Math.PI * 1.15, Math.PI * 1.85);
    ctx.stroke();

    // Layer 2: M 3.6 6.4 Q 7.5 3.8 11.4 6.4
    ctx.beginPath();
    ctx.lineWidth = 1.0;
    ctx.arc(cx, cy + 1.2, 4.8, Math.PI * 1.2, Math.PI * 1.8);
    ctx.stroke();

    // Layer 3: M 1.9 4.6 Q 7.5 1.2 13.1 4.6
    ctx.beginPath();
    ctx.lineWidth = 0.9;
    ctx.arc(cx, cy + 0.4, 7.2, Math.PI * 1.25, Math.PI * 1.75);
    ctx.stroke();

    ctx.restore();
}

/** 绘制 Router 符号 */
function drawRouter(ctx, cx, cy) {
    ctx.save();
    ctx.strokeStyle = 'white';
    ctx.lineWidth = 0.8;
    ctx.lineCap = 'round';

    // 机身
    ctx.beginPath();
    ctx.roundRect(cx - 3.5, cy - 1.2, 7, 2.4, 0.6);
    ctx.fillStyle = 'rgba(0,0,0,0.22)';
    ctx.fill();
    ctx.stroke();

    // 天线
    ctx.lineWidth = 0.9;
    ctx.beginPath();
    ctx.moveTo(cx - 2.3, cy - 1.2); ctx.lineTo(cx - 3.0, cy - 4.2);
    ctx.moveTo(cx + 2.3, cy - 1.2); ctx.lineTo(cx + 3.0, cy - 4.2);
    ctx.stroke();

    ctx.restore();
}

/** 绘制 Starlink 符号 */
function drawStarlink(ctx, cx, cy) {
    ctx.save();
    ctx.strokeStyle = 'white';
    ctx.lineWidth = 1.0;
    ctx.lineCap = 'round';

    // 十字
    ctx.beginPath();
    ctx.moveTo(cx - 4, cy); ctx.lineTo(cx + 4, cy);
    ctx.moveTo(cx, cy - 4); ctx.lineTo(cx, cy + 4);
    ctx.stroke();

    // 轨道弧
    ctx.lineWidth = 0.9;
    ctx.beginPath();
    ctx.arc(cx, cy, 3.5, -Math.PI * 0.7, -Math.PI * 0.3);
    ctx.stroke();

    ctx.restore();
}

/** 绘制 PPPoE 客户人像符号（与 ONU 的 WiFi 图标明显区分） */
function drawUserIcon(ctx, cx, cy) {
    ctx.save();
    ctx.fillStyle = 'white';

    // 头部圆点
    ctx.beginPath();
    ctx.arc(cx, cy - 1.8, 2.0, 0, Math.PI * 2);
    ctx.fill();

    // 肩部半圆弧
    ctx.beginPath();
    ctx.arc(cx, cy + 4.4, 3.8, Math.PI * 1.12, Math.PI * 1.88, false);
    ctx.closePath();
    ctx.fill();

    ctx.restore();
}

function resolveMarkerColor(m, theme) {
    if (m && m.role === 'pppoe_customer') {
        return theme.pppoeCustomer || '#7c3aed';
    }
    return theme.badgeColor;
}

/** 绘制文本符号 (SW, TX, RX, ⚡) */
function drawTextSymbol(ctx, cx, cy, text, size, weight = '900', color = 'white') {
    ctx.save();
    ctx.font = `${weight} ${size}px Arial,sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = color;
    ctx.fillText(text, cx, cy + 0.8);
    ctx.restore();
}

/**
 * 核心绘制逻辑：1:1 视觉对齐 IconFactory
 */
function drawDeviceMarker(ctx, x, y, m, zoom) {
    const color = m._xnet_color || '#22c55e';
    const role = m.role || 'standard';
    const isCritical = m._xnet_is_critical;

    ctx.save();

    const state = getStatus(m);
    const theme = getTheme(state);
    const isOffline = theme.level === THEME_LEVELS.CRITICAL;

    // Reduce opacity of the entire marker if offline RX
    if (role === 'bridge_rx' && isOffline) {
        ctx.globalAlpha = 0.65;
    }

    // 1. 绘制告警光晕 / RX 状态 Glow
    if (role === 'bridge_rx') {
        ctx.save();
        let glowColor = '#10b981';
        let glowRadius = 14;
        let glowOpacity = 0.4;
        
        if (isOffline) {
            glowColor = '#ef4444';
            glowRadius = 18;
            glowOpacity = 0.6;
        } else if (theme.level === THEME_LEVELS.WARNING || theme.level === THEME_LEVELS.PENDING) {
            glowColor = '#fbbf24';
            glowRadius = 16;
            glowOpacity = 0.5;
        }
        
        const radGrad = ctx.createRadialGradient(x, y - 12.5, 4, x, y - 12.5, glowRadius);
        radGrad.addColorStop(0, glowColor);
        radGrad.addColorStop(0.3, glowColor);
        radGrad.addColorStop(1, 'rgba(0,0,0,0)');
        
        ctx.fillStyle = radGrad;
        ctx.globalAlpha = glowOpacity;
        ctx.beginPath();
        ctx.arc(x, y - 12.5, glowRadius, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
    } else if (isCritical) {
        ctx.save();
        ctx.beginPath();
        ctx.arc(x, y - 12.5, 10, 0, Math.PI * 2);
        ctx.fillStyle = color;
        ctx.globalAlpha = 0.15;
        ctx.fill();
        ctx.restore();
    }

    // 2. 绘制 Pin 基础轮廓
    const cy = drawPinBase(ctx, x, y, color);

    // 3. 绘制内部符号
    switch (role) {
        case 'power_node':
        case 'ats_power_node':
            drawTextSymbol(ctx, x, cy, '⚡', 8, 'bold', 'rgba(0,0,0,0.85)');
            break;
        case 'ring_switch':
        case 'standard_switch':
            drawTextSymbol(ctx, x, cy, 'SW', 5);
            break;
        case 'router':
            drawRouter(ctx, x, cy);
            break;
        case 'starlink':
            drawStarlink(ctx, x, cy);
            break;
        case 'bridge_tx':
            drawTextSymbol(ctx, x, cy, 'TX', 5.5);
            break;
        case 'bridge_rx':
            drawTextSymbol(ctx, x, cy, 'RX', 5.5);
            break;
        case 'pppoe_customer':
            drawUserIcon(ctx, x, cy);
            break;
        default: // standard, pppoe_onu
            drawWifi(ctx, x, cy);
            break;
    }

    // 3b. 无上级设备告警小角标（非 MikroTik 根节点且未设任何数据/供电上级）
    const isRootNode = Boolean(m.isMikrotikRoot || role === 'mikrotik_root');
    const hasUpstream = Boolean(m.upstream?.dataId || m.upstream?.powerId || m.upstream_data_id || m.upstream_power_id);
    if (!isRootNode && !hasUpstream) {
        const bx = x + 9;
        const by = cy - 9;
        ctx.save();
        ctx.beginPath();
        ctx.arc(bx, by, 5.5, 0, Math.PI * 2);
        ctx.fillStyle = '#f59e0b';
        ctx.fill();
        ctx.lineWidth = 1.2;
        ctx.strokeStyle = '#ffffff';
        ctx.stroke();
        ctx.fillStyle = '#111827';
        ctx.font = 'bold 8px sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('!', bx, by + 0.5);
        ctx.restore();
    }

    // 4. 绘制标签 (Hide at zoom < 14)
    if (zoom >= 14 && m.name) {
        let labelX = x;
        let labelY = y - 30; // 稍微上移
        let align = 'center';
        
        // Dynamic label collision avoidance based on upstream connection angle
        if (m._upstream_angle !== undefined && m._upstream_dx !== undefined && m._upstream_dy !== undefined) {
            const dx = m._upstream_dx;
            const dy = m._upstream_dy;
            
            if (Math.abs(dy) > Math.abs(dx)) {
                if (dy < 0) {
                    // Upstream is North (above RX), place label below RX pin
                    labelY = y + 10;
                } else {
                    // Upstream is South (below RX), place label above RX pin
                    labelY = y - 30;
                }
            } else {
                if (dx < 0) {
                    // Upstream is West (left of RX), place label to the right
                    labelX = x + 16;
                    labelY = y - 12;
                    align = 'left';
                } else {
                    // Upstream is East (right of RX), place label to the left
                    labelX = x - 16;
                    labelY = y - 12;
                    align = 'right';
                }
            }
        }
        
        drawLabel(ctx, labelX, labelY, m.name, align);
    }

    ctx.restore();
}

export const CanvasMarkerLayer = window.L.Layer.extend({
    initialize: function (options) {
        window.L.setOptions(this, options);
        this.spatialIndex = new SpatialIndex();
        this.onClickCb = null;
        this.onDragStartCb = null;
        this.onDragCb = null;
        this.onDragEndCb = null;
        this.onDragCancelCb = null;
        this._markers = new Map();
        this._dirty = false;
        this._animationFrameId = null;
        this._draggingMarker = null;
        this._isDragging = false;
        this._activeTouchId = null;
        this._touchStartPoint = null;
        this._disabledMapDragging = false;
        this._lastDragEndAt = 0;
        this._isZooming = false;
    },

    onAdd: function (map) {
        this._map = map;
        this._canvas = window.L.DomUtil.create('canvas', 'leaflet-canvas-marker-layer leaflet-zoom-animated');
        this._ctx = this._canvas.getContext('2d', { alpha: true });
        this._overlayPane = map.getPanes().overlayPane;
        this._overlayPane.appendChild(this._canvas);
        
        map.on('move', this._onMove, this);
        map.on('moveend', this._onMoveEnd, this);
        map.on('viewreset', this._onMoveEnd, this);
        map.on('zoomstart', this._onZoomStart, this);
        map.on('zoom', this._onMove, this);
        map.on('zoomend', this._onZoomEnd, this);
        map.on('resize', this._resize, this);
        if (map.options.zoomAnimation && window.L.Browser.any3d) {
            map.on('zoomanim', this._animateZoom, this);
        }
        
        window.L.DomEvent.on(this._canvas, 'click', this._onCanvasClick, this);
        window.L.DomEvent.on(this._canvas, 'mousemove', this._onCanvasMouseMove, this);

        // Capture phase on overlayPane so touching/clicking a marker overlapped by a topology SVG line
        // still starts marker drag cleanly, while controls/popups/vertex handles remain untouched.
        this._onMouseDownCaptureBound = this._onMouseDown.bind(this);
        this._onTouchStartBound = this._onTouchStart.bind(this);
        this._overlayPane.addEventListener('mousedown', this._onMouseDownCaptureBound, { capture: true });
        this._overlayPane.addEventListener('touchstart', this._onTouchStartBound, { capture: true, passive: false });
        
        this._resize();
        this._onMoveEnd();
    },

    _cleanupGlobalDragListeners: function () {
        if (this._onMouseMoveBound) {
            window.removeEventListener('mousemove', this._onMouseMoveBound);
            this._onMouseMoveBound = null;
        }
        if (this._onMouseUpBound) {
            window.removeEventListener('mouseup', this._onMouseUpBound);
            this._onMouseUpBound = null;
        }
        if (this._onTouchMoveBound) {
            window.removeEventListener('touchmove', this._onTouchMoveBound, { passive: false });
            this._onTouchMoveBound = null;
        }
        if (this._onTouchEndBound) {
            window.removeEventListener('touchend', this._onTouchEndBound);
            this._onTouchEndBound = null;
        }
        if (this._onTouchCancelBound) {
            window.removeEventListener('touchcancel', this._onTouchCancelBound);
            this._onTouchCancelBound = null;
        }
        this._restoreMapDraggingAfterDrag();
        this._draggingMarker = null;
        this._isDragging = false;
        this._activeTouchId = null;
        this._touchStartPoint = null;
    },

    _disableMapDraggingForDrag: function () {
        if (this._map && this._map.dragging && this._map.dragging.enabled()) {
            this._map.dragging.disable();
            this._disabledMapDragging = true;
        }
    },

    _restoreMapDraggingAfterDrag: function () {
        if (this._disabledMapDragging && this._map && this._map.dragging) {
            this._map.dragging.enable();
        }
        this._disabledMapDragging = false;
    },

    _clientPointToLatLng: function (clientX, clientY) {
        const rect = this._map.getContainer().getBoundingClientRect();
        const containerPoint = window.L.point(clientX - rect.left, clientY - rect.top);
        return this._map.containerPointToLatLng(containerPoint);
    },

    onRemove: function (map) {
        // [FIX-Medium-MemLeak] 如果组件在拖拽过程中被卸载（如路由切换、告警弹框跳页），
        // 必须清除 window 上的全局事件监听器并恢复地图拖拽，否则整个 Layer 实例将被 Closure 捕获而无法 GC
        this._cleanupGlobalDragListeners();

        if (this._animationFrameId) cancelAnimationFrame(this._animationFrameId);
        if (this._overlayPane) {
            if (this._onMouseDownCaptureBound) {
                this._overlayPane.removeEventListener('mousedown', this._onMouseDownCaptureBound, { capture: true });
                this._onMouseDownCaptureBound = null;
            }
            if (this._onTouchStartBound) {
                this._overlayPane.removeEventListener('touchstart', this._onTouchStartBound, { capture: true });
                this._onTouchStartBound = null;
            }
            this._overlayPane = null;
        }
        window.L.DomEvent.off(this._canvas, 'click', this._onCanvasClick, this);
        window.L.DomEvent.off(this._canvas, 'mousemove', this._onCanvasMouseMove, this);
        window.L.DomUtil.remove(this._canvas);
        
        map.off('move', this._onMove, this);
        map.off('moveend', this._onMoveEnd, this);
        map.off('viewreset', this._onMoveEnd, this);
        map.off('zoomstart', this._onZoomStart, this);
        map.off('zoom', this._onMove, this);
        map.off('zoomend', this._onZoomEnd, this);
        map.off('resize', this._resize, this);
        if (map.options.zoomAnimation) {
            map.off('zoomanim', this._animateZoom, this);
        }
    },

    onClick: function (cb) {
        this.onClickCb = cb;
    },

    onDragStart:  function (cb) { this.onDragStartCb = cb; },
    onDrag:       function (cb) { this.onDragCb = cb; },
    onDragEnd:    function (cb) { this.onDragEndCb = cb; },
    onDragCancel: function (cb) { this.onDragCancelCb = cb; },

    _onMouseDown: function (e) {
        // [FIX] 使用 _editModeEnabled flag 控制拖拽，而非 onDragStartCb（后者会被覆盖）
        if (!this._map || !this._editModeEnabled) return;
        if (e.button !== undefined && e.button !== 0) return;
        
        const clickLatLng = this._clientPointToLatLng(e.clientX, e.clientY);
        const marker = this._findMarkerAt(clickLatLng, 18);
        
        if (marker) {
            this._draggingMarker = marker;
            this._isDragging = false;
            
            this._disableMapDraggingForDrag();
            e.preventDefault();
            e.stopPropagation();
            window.L.DomEvent.stopPropagation(e);
            
            this._onMouseMoveBound = this._onMouseMove.bind(this);
            this._onMouseUpBound = this._onMouseUp.bind(this);
            
            window.addEventListener('mousemove', this._onMouseMoveBound);
            window.addEventListener('mouseup', this._onMouseUpBound);
        }
    },

    _onMouseMove: function (e) {
        if (!this._draggingMarker) return;
        
        if (!this._isDragging) {
            this._isDragging = true;
            if (this.onDragStartCb) this.onDragStartCb(this._draggingMarker);
        }
        
        const newLatLng = this._clientPointToLatLng(e.clientX, e.clientY);
        this._draggingMarker.lat = newLatLng.lat;
        this._draggingMarker.lng = newLatLng.lng;
        
        this.spatialIndex.updateMarker(this._draggingMarker);
        this._syncCanvasAndRedrawNow();
        
        if (this.onDragCb) this.onDragCb(this._draggingMarker);
    },

    _onMouseUp: function (e) {
        const marker = this._draggingMarker;
        const wasDragging = this._isDragging;
        this._cleanupGlobalDragListeners();
        
        if (marker && wasDragging) {
            this._lastDragEndAt = Date.now();
            if (this.onDragEndCb) this.onDragEndCb(marker);
        }
    },

    _onTouchStart: function (e) {
        if (!this._map || !this._editModeEnabled) return;
        // Let multi-touch gestures (pinch zoom) pass through to Leaflet untouched
        if (!e.touches || e.touches.length !== 1) return;

        const touch = e.touches[0];
        const touchLatLng = this._clientPointToLatLng(touch.clientX, touch.clientY);
        // Finger-friendly 30px hit radius on touch screens
        const marker = this._findMarkerAt(touchLatLng, 30);

        if (!marker) {
            return;
        }

        this._draggingMarker = marker;
        this._isDragging = false;
        this._activeTouchId = touch.identifier;
        this._touchStartPoint = { x: touch.clientX, y: touch.clientY };

        // Prevent Leaflet map pan and page scroll from stealing the touch gesture
        this._disableMapDraggingForDrag();
        e.preventDefault();
        e.stopPropagation();

        this._onTouchMoveBound = this._onTouchMove.bind(this);
        this._onTouchEndBound = this._onTouchEnd.bind(this);
        this._onTouchCancelBound = this._onTouchCancel.bind(this);

        window.addEventListener('touchmove', this._onTouchMoveBound, { passive: false });
        window.addEventListener('touchend', this._onTouchEndBound);
        window.addEventListener('touchcancel', this._onTouchCancelBound);
    },

    _findActiveTouch: function (touchList) {
        if (!touchList || touchList.length === 0) return null;
        if (this._activeTouchId != null) {
            for (let i = 0; i < touchList.length; i++) {
                if (touchList[i].identifier === this._activeTouchId) {
                    return touchList[i];
                }
            }
        }
        return touchList[0];
    },

    _onTouchMove: function (e) {
        if (!this._draggingMarker) return;
        const touch = this._findActiveTouch(e.touches);
        if (!touch) return;

        e.preventDefault();
        e.stopPropagation();

        if (!this._isDragging && this._touchStartPoint) {
            const dx = touch.clientX - this._touchStartPoint.x;
            const dy = touch.clientY - this._touchStartPoint.y;
            if (Math.hypot(dx, dy) < 4) {
                return;
            }
            this._isDragging = true;
            if (this.onDragStartCb) this.onDragStartCb(this._draggingMarker);
        }

        const newLatLng = this._clientPointToLatLng(touch.clientX, touch.clientY);
        this._draggingMarker.lat = newLatLng.lat;
        this._draggingMarker.lng = newLatLng.lng;

        this.spatialIndex.updateMarker(this._draggingMarker);
        this._syncCanvasAndRedrawNow();

        if (this.onDragCb) this.onDragCb(this._draggingMarker);
    },

    _onTouchEnd: function (e) {
        const marker = this._draggingMarker;
        const wasDragging = this._isDragging;
        this._cleanupGlobalDragListeners();

        if (marker && wasDragging) {
            this._lastDragEndAt = Date.now();
            if (this.onDragEndCb) this.onDragEndCb(marker);
        } else if (marker && !wasDragging && this.onClickCb) {
            // Since touchstart called preventDefault() to stop map pan, fire click callback for short taps
            this._lastDragEndAt = Date.now();
            this.onClickCb(marker, { latlng: window.L.latLng(marker.lat, marker.lng) });
        }
    },

    _onTouchCancel: function () {
        const marker = this._draggingMarker;
        const wasDragging = this._isDragging;
        this._cleanupGlobalDragListeners();

        if (marker && wasDragging) {
            this._lastDragEndAt = Date.now();
            if (this.onDragCancelCb) this.onDragCancelCb(marker);
        }
    },

    _findMarkerAt: function (latlng, hitRadiusPx = 18) {
        const mapSize  = this._map.getSize();
        const bounds   = this._map.getBounds();
        const latSpan  = bounds.getNorth() - bounds.getSouth();
        const lngSpan  = bounds.getEast()  - bounds.getWest();

        const pinOffsetPx = 12;

        const latPerPx  = latSpan / mapSize.y;
        const lngPerPx  = lngSpan / mapSize.x;

        const searchLat = latlng.lat - latPerPx * pinOffsetPx;
        const tolerance  = Math.max(latPerPx, lngPerPx) * hitRadiusPx;

        return this.spatialIndex.findNearest(searchLat, latlng.lng, tolerance);
    },

    render: function (markerData) {
        // 全量构建，因为 Canvas 渲染主要性能在绘制而非索引
        this._markers.clear();
        for (const m of markerData) {
            const state = getStatus(m);
            const theme = getTheme(state);
            m._xnet_color = resolveMarkerColor(m, theme);
            m._xnet_is_critical = (theme.level === THEME_LEVELS.CRITICAL);
            this._markers.set(String(m.id), m);
        }
        this.spatialIndex.buildIndex(markerData);
        this.requestRedraw();
    },

    requestRedraw: function () {
        if (!this._dirty) {
            this._dirty = true;
            this._animationFrameId = requestAnimationFrame(() => this._redraw());
        }
    },

    _resize: function () {
        const size = this._map.getSize();
        const ratio = window.devicePixelRatio || 1;
        this._canvas.width = size.x * ratio;
        this._canvas.height = size.y * ratio;
        this._canvas.style.width = size.x + 'px';
        this._canvas.style.height = size.y + 'px';
        this._ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
        this.requestRedraw();
    },

    _onMove: function () {
        if (!this._map || this._isZooming) return;
        this._syncCanvasAndRedrawNow();
    },

    _onMoveEnd: function () {
        this._isZooming = false;
        this._syncCanvasAndRedrawNow();
    },

    _onZoomStart: function () {
        this._isZooming = true;
    },

    _onZoomEnd: function () {
        this._isZooming = false;
        this._syncCanvasAndRedrawNow();
    },

    _syncCanvasAndRedrawNow: function () {
        if (!this._map || !this._canvas) return;
        if (this._animationFrameId) {
            cancelAnimationFrame(this._animationFrameId);
            this._animationFrameId = null;
        }
        this._dirty = false;
        this._redraw();
    },

    _animateZoom: function (e) {
        const scale = this._map.getZoomScale(e.zoom);
        const offset = this._map._latLngBoundsToNewLayerBounds(this._map.getBounds(), e.zoom, e.center).min;
        window.L.DomUtil.setTransform(this._canvas, offset, scale);
    },

    _onCanvasMouseMove: function (e) {
        if (!this._map || this._draggingMarker) return;
        
        const latlng = this._map.mouseEventToLatLng(e);
        const marker = this._findMarkerAt(latlng);
        
        if (marker) {
            this._canvas.style.cursor = 'pointer';
        } else {
            this._canvas.style.cursor = '';
        }
    },

    _onCanvasClick: function (e) {
        if (!this.onClickCb || !this._map) return;
        if (this._lastDragEndAt && (Date.now() - this._lastDragEndAt) < 400) return;
        const clickLatLng = this._map.mouseEventToLatLng(e);

        // 15x20 图标，针尖在底部中心。点击范围向上偏移约 12px 才是圆心。
        const mapSize  = this._map.getSize();
        const bounds   = this._map.getBounds();
        const latSpan  = bounds.getNorth() - bounds.getSouth();
        const lngSpan  = bounds.getEast()  - bounds.getWest();

        const pinOffsetPx = 12;
        const hitRadiusPx = 18;

        const latPerPx  = latSpan / mapSize.y;
        const lngPerPx  = lngSpan / mapSize.x;

        const searchLat = clickLatLng.lat - latPerPx * pinOffsetPx;
        const tolerance  = Math.max(latPerPx, lngPerPx) * hitRadiusPx;

        const nearest = this.spatialIndex.findNearest(searchLat, clickLatLng.lng, tolerance);
        if (nearest) {
            window.L.DomEvent.stopPropagation(e);
            this.onClickCb(nearest, { latlng: window.L.latLng(nearest.lat, nearest.lng) });
        }
    },

    _redraw: function () {
        if (!this._map || !this._canvas || this._isZooming) return;
        this._dirty = false;

        // Always lock canvas origin to current viewport top-left in layer space so
        // latLngToContainerPoint() never drifts against Leaflet's mapPane translation.
        const topLeft = this._map.containerPointToLayerPoint([0, 0]);
        window.L.DomUtil.setPosition(this._canvas, topLeft);
        
        const size = this._map.getSize();
        const ratio = window.devicePixelRatio || 1;
        const targetW = Math.round(size.x * ratio);
        const targetH = Math.round(size.y * ratio);
        if (this._canvas.width !== targetW || this._canvas.height !== targetH) {
            this._canvas.width = targetW;
            this._canvas.height = targetH;
            this._canvas.style.width = size.x + 'px';
            this._canvas.style.height = size.y + 'px';
            this._ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
        }
        this._ctx.clearRect(0, 0, size.x, size.y);
        
        const bounds = this._map.getBounds();
        const padBounds = bounds.pad(0.1);
        
        const visibleMarkers = this.spatialIndex.findInBounds(padBounds);
        const zoom = this._map.getZoom();

        for (const m of visibleMarkers) {
            const p = this._map.latLngToContainerPoint([m.lat, m.lng]);
            drawDeviceMarker(this._ctx, p.x, p.y, m, zoom);
        }
    },

    destroy: function () {
        // [FIX-Medium-MemLeak] 防止 window 全局监听器泄漏并恢复地图拖拽
        this._cleanupGlobalDragListeners();

        if (this._map) {
            this._map.removeLayer(this);
        }
        this.spatialIndex.clear();
        this._markers.clear();
        this.onClickCb = null;
        this.onDragStartCb = null;
        this.onDragCb = null;
        this.onDragEndCb = null;
        this.onDragCancelCb = null;
    }
});
