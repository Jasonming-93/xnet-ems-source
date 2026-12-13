import { THEME_LEVELS } from "../../design/themeSystem.js";

function escapeHtml(unsafe) {
    if (unsafe == null) return '';
    return String(unsafe)
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#039;");
}

/**
 * IconFactory — Google Earth 小号水滴 Pin
 * ══════════════════════════════════════════
 * 尺寸: 16×24 px  (匹配 Google Earth 小号位置标记)
 * 圆心: (8, 8)  半径: 6  针尖: (8, 23)
 * 锚点: [8, 23] — 针尖对齐地理坐标
 */
export function createIcon(role, theme, name = '') {
    // ── 名称标签 ─────────────────────────────────────────────
    let displayName = name;
    const ipMatch = displayName.match(/^(\d{1,3}\.){3}(\d{1,3})$/);
    if (ipMatch) displayName = `IP:${ipMatch[2]}`;
    const safe = escapeHtml(displayName);
    const labelHtml = safe
        ? `<div style="position:absolute;bottom:100%;left:50%;transform:translateX(-50%);margin-bottom:4px;color:#fff;font-size:11px;font-weight:800;font-family:'Inter',sans-serif;white-space:nowrap;pointer-events:none;background:rgba(0,0,0,0.4);padding:1px 6px;border-radius:4px;backdrop-filter:blur(2px);text-shadow:0 1px 2px rgba(0,0,0,0.8);z-index:10;border:1px solid rgba(255,255,255,0.15);">${safe}</div>`
        : '';

    // ── 水滴路径 (精致紧凑型锐利针脚, 15x20) ─────────────
    // 宽 15，高 20。圆心 (7.5, 7)，半径 r=7。保留了上方高占比的正圆形，下端切线角度收缩更紧密，整体更加精致小巧
    const drop = `M 7.5 19.5 L 1.7 10.9 A 7 7 0 1 1 13.3 10.9 Z`;

    // ── 颜色 & 内部符号 ───────────────────────────────────────
    let pinColor, innerSvg;

    switch (role) {
        case 'power_node':
        case 'ats_power_node':
            pinColor = theme.power || '#f59e0b';
            innerSvg = `<text x="7.5" y="7.8" text-anchor="middle" dominant-baseline="middle"
                font-size="8" fill="rgba(0,0,0,0.85)">⚡</text>`;
            break;

        case 'ring_switch':
        case 'standard_switch':
            pinColor = theme.switch?.top || '#3b82f6';
            innerSvg = `<text x="7.5" y="7.8" text-anchor="middle" dominant-baseline="middle"
                font-size="5" font-weight="900" font-family="Arial,sans-serif"
                fill="white">SW</text>`;
            break;

        case 'router':
            pinColor = theme.router?.body || '#8b5cf6';
            innerSvg = `
                <rect x="4" y="5.8" width="7" height="2.4" rx="0.6"
                      fill="rgba(0,0,0,0.22)" stroke="white" stroke-width="0.8"/>
                <line x1="5.2" y1="5.8" x2="4.5" y2="2.8"
                      stroke="white" stroke-width="0.9" stroke-linecap="round"/>
                <line x1="9.8" y1="5.8" x2="10.5" y2="2.8"
                      stroke="white" stroke-width="0.9" stroke-linecap="round"/>`;
            break;

        case 'starlink':
            pinColor = theme.starlink || '#0ea5e9';
            innerSvg = `
                <line x1="3.5" y1="7" x2="11.5" y2="7"
                      stroke="white" stroke-width="1" stroke-linecap="round"/>
                <line x1="7.5" y1="3" x2="7.5"  y2="11"
                      stroke="white" stroke-width="1" stroke-linecap="round"/>
                <path d="M 4.5 4.5 Q 7.5 1.5 10.5 4.5"
                      fill="none" stroke="white" stroke-width="0.9" stroke-linecap="round"/>`;
            break;

        case 'bridge_tx':
            pinColor = theme.bridge || '#06b6d4';
            innerSvg = `<text x="7.5" y="7.8" text-anchor="middle" dominant-baseline="middle"
                font-size="5.5" font-weight="900" font-family="Arial,sans-serif"
                fill="white">TX</text>`;
            break;

        case 'bridge_rx':
            pinColor = theme.bridge || '#06b6d4';
            innerSvg = `<text x="7.5" y="7.8" text-anchor="middle" dominant-baseline="middle"
                font-size="5.5" font-weight="900" font-family="Arial,sans-serif"
                fill="white">RX</text>`;
            break;

        case 'pppoe_onu':
            pinColor = theme.pppoe || '#1a5c1a';
            innerSvg = `
                <circle cx="7.5" cy="10.2" r="1.1" fill="white" opacity="0.95"/>
                <path d="M 5.3 8.2 Q 7.5 6.5 9.7 8.2"
                      fill="none" stroke="white" stroke-width="1.1" stroke-linecap="round"/>
                <path d="M 3.6 6.4 Q 7.5 3.8 11.4 6.4"
                      fill="none" stroke="white" stroke-width="1.0" stroke-linecap="round"/>
                <path d="M 1.9 4.6 Q 7.5 1.2 13.1 4.6"
                      fill="none" stroke="white" stroke-width="0.9" stroke-linecap="round"/>`;
            break;

        case 'pppoe_customer':
            pinColor = theme.pppoeCustomer || '#7c3aed';
            innerSvg = `
                <circle cx="7.5" cy="5.2" r="2.0" fill="white" opacity="0.95"/>
                <path d="M 3.9 10.6 A 3.8 3.8 0 0 1 11.1 10.6 Z" fill="white" opacity="0.95"/>`;
            break;

        default: // standard
            pinColor = theme.hotspot || '#22c55e';
            innerSvg = `
                <circle cx="7.5" cy="10.2" r="1.1" fill="white" opacity="0.95"/>
                <path d="M 5.3 8.2 Q 7.5 6.5 9.7 8.2"
                      fill="none" stroke="white" stroke-width="1.1" stroke-linecap="round"/>
                <path d="M 3.6 6.4 Q 7.5 3.8 11.4 6.4"
                      fill="none" stroke="white" stroke-width="1.0" stroke-linecap="round"/>
                <path d="M 1.9 4.6 Q 7.5 1.2 13.1 4.6"
                      fill="none" stroke="white" stroke-width="0.9" stroke-linecap="round"/>`;
            break;
    }


    // ── CRITICAL 告警光晕与脉冲动画 ───────────────────────────
    const glow = (theme.level === THEME_LEVELS.CRITICAL)
        ? `filter:drop-shadow(0 0 4px ${pinColor});`
        : '';

    const pulseDiv = theme.pulseClass
        ? `<div class="${theme.pulseClass}" style="position:absolute;top:0;left:0.5px;width:14px;height:14px;border-radius:50%;z-index:0;"></div>`
        : '';

    const iconHtml = `
        <div style="position:relative;width:15px;height:20px;">
            ${pulseDiv}
            <div style="position:absolute;top:0;left:0;width:100%;height:100%;z-index:1;${glow}">
                <svg width="15" height="20" viewBox="0 0 15 20"
                     xmlns="http://www.w3.org/2000/svg"
                     style="filter:drop-shadow(0px 1px 3px rgba(0,0,0,0.5));">
                    <path d="${drop}"
                          fill="${pinColor}"
                          stroke="rgba(255,255,255,0.95)"
                          stroke-width="1.0"
                          stroke-linejoin="round"/>
                    ${innerSvg}
                </svg>
            </div>
            ${labelHtml}
        </div>`;

    return {
        iconHtml,
        iSize:   [15, 20],
        iAnchor: [7.5, 19.5],   // 针尖精确落在底部中心处
    };
}
