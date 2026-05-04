import { THEME_LEVELS } from "../../design/themeSystem.js";

/**
 * P0 IconFactory: 解耦 GeoMap 的图标渲染逻辑
 * 将复杂的 SVG 和 HTML 拼接逻辑从 Vue 组件剥离，保持 GeoMap.vue 纯地图控制职责。
 * @param {string} role 设备物理角色
 * @param {object} theme 主题视觉配置对象
 * @returns {object} 包含 iconHtml, iSize, iAnchor 的图标配置
 */
export function createIcon(role, theme) {
    let iconHtml = ''; 
    let iSize = [8, 8]; 
    let iAnchor = [4, 4];
    const animClass = theme.pulseClass;

    if (role === 'power_node') {
        // 独立供电：17x17 黄底方块（与 AP 水滴宽度对齐）
        iconHtml = `<div style="width: 17px; height: 17px; background: #ffc107; border-radius: 3px; display: flex; align-items: center; justify-content: center; font-size: 12px; font-weight: bold; color: black; border: 1px solid white; box-shadow: 0 1px 3px rgba(0,0,0,0.4);">⚡</div>`;
        iSize = [17, 17]; 
        iAnchor = [8, 8];
    } else if (role === 'ats_power_node') {
        // ATS 电源切换节点：带环形切换箭头和中心闪电标志的圆圈
        iconHtml = `<div class="${animClass}" style="position: relative; width: 26px; height: 26px; display: flex; align-items: center; justify-content: center;">
            <svg width="26" height="26" viewBox="0 0 24 24" style="filter: drop-shadow(0px 2px 3px rgba(0,0,0,0.5));">
                <circle cx="12" cy="12" r="11" fill="#ffc107" stroke="white" stroke-width="1.5"/>
                <!-- 旋转切换箭头 (sync icon) -->
                <path d="M12 4V1L8 5l4 4V6c3.31 0 6 2.69 6 6 0 1.01-.25 1.97-.7 2.8l1.46 1.46C19.54 15.03 20 13.57 20 12c0-4.42-3.58-8-8-8zm0 14c-3.31 0-6-2.69-6-6 0-1.01.25-1.97.7-2.8L5.24 7.74C4.46 8.97 4 10.43 4 12c0 4.42 3.58 8 8 8v3l4-4-4-4v3z" fill="rgba(0,0,0,0.4)" transform="translate(12, 12) scale(0.9) translate(-12, -12)"/>
                <!-- 中心闪电 -->
                <text x="12" y="16" font-size="11" text-anchor="middle" fill="black" font-weight="bold">⚡</text>
            </svg>
        </div>`;
        iSize = [26, 26]; 
        iAnchor = [13, 13];
    } else if (role === 'ring_switch' || role === 'standard_switch') {
        // 交换机：精仿 Cisco 3D 蓝色方块风格（带状态规则联动）
        const sColorTop = theme.switch.top;
        const sColorLeft = theme.switch.left;
        const sColorRight = theme.switch.right;
        
        iconHtml = `<div class="${animClass}" style="position: relative; width: 30px; height: 24px; display: flex; align-items: center; justify-content: center;">
            <svg width="30" height="24" viewBox="0 0 28 20" style="filter: drop-shadow(0px 3px 4px rgba(0,0,0,0.5));">
                <!-- 右侧面 -->
                <path d="M 14 14 L 26 8 L 26 12 L 14 18 Z" fill="${sColorRight}" stroke="none"/>
                <!-- 左侧面 -->
                <path d="M 2 8 L 14 14 L 14 18 L 2 12 Z" fill="${sColorLeft}" stroke="none"/>
                <!-- 顶面 -->
                <polygon points="14,2 26,8 14,14 2,8" fill="${sColorTop}" stroke="none"/>
                <!-- 轮廓线 -->
                <path d="M 14 2 L 26 8 L 26 12 L 14 18 L 2 12 L 2 8 Z" fill="none" stroke="white" stroke-width="1.2" stroke-linejoin="round"/>
                <path d="M 14 14 L 2 8 M 14 14 L 26 8 M 14 14 L 14 18" fill="none" stroke="white" stroke-width="1.2" stroke-linejoin="round"/>
                
                <!-- 左侧面的 SWITCH 文字 -->
                <text x="3.5" y="12.5" fill="rgba(255,255,255,0.9)" font-size="2.6" font-family="Arial, sans-serif" font-weight="900" transform="rotate(26.5, 3.5, 12.5)">SWITCH</text>

                <!-- Cisco 经典向外箭头 -->
                <ellipse cx="14" cy="8" rx="2.8" ry="1.4" fill="none" stroke="white" stroke-width="1.5"/>
                <g stroke="white" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" fill="none">
                    <!-- 右上 -->
                    <path d="M 16.5 6.7 L 21 4.5 M 21 4.5 L 18 4 M 21 4.5 L 20 6.5" />
                    <!-- 左上 -->
                    <path d="M 11.5 6.7 L 7 4.5 M 7 4.5 L 10 4 M 7 4.5 L 8 6.5" />
                    <!-- 右下 -->
                    <path d="M 16.5 9.3 L 21 11.5 M 21 11.5 L 20 9.5 M 21 11.5 L 18 12" />
                    <!-- 左下 -->
                    <path d="M 11.5 9.3 L 7 11.5 M 7 11.5 L 8 9.5 M 7 11.5 L 10 12" />
                </g>
            </svg>
        </div>`;
        iSize = [30, 24]; 
        iAnchor = [15, 12];
    } else if (role === 'router') {
        // 路由器：精仿 Cisco 3D 风格（带状态规则联动）
        const rColorBody = theme.router.body;
        const rColorTop = theme.router.top;
        
        iconHtml = `<div class="${animClass}" style="position: relative; width: 24px; height: 24px; border-radius: 50%; display: flex; align-items: center; justify-content: center;">
            <svg width="24" height="20" viewBox="0 0 24 20" style="filter: drop-shadow(0px 2px 3px rgba(0,0,0,0.5));">
                <path d="M 2 8 L 2 14 C 2 18 22 18 22 14 L 22 8 Z" fill="${rColorBody}" stroke="white" stroke-width="1.2"/>
                <ellipse cx="12" cy="8" rx="10" ry="4" fill="${rColorTop}" stroke="white" stroke-width="1.2"/>
                <g stroke="white" stroke-width="1" stroke-linecap="round" stroke-linejoin="round" fill="none">
                    <path d="M 11 7.5 L 7 7.5 L 7 6 M 7 6 L 5.5 7 M 7 6 L 8.5 7" />
                    <path d="M 13 7.5 L 17 7.5 L 17 6 M 17 6 L 15.5 7 M 17 6 L 18.5 7" />
                    <path d="M 11 8.5 L 7 8.5 L 7 10 M 7 10 L 5.5 9 M 7 10 L 8.5 9" />
                    <path d="M 13 8.5 L 17 8.5 L 17 10 M 17 10 L 15.5 9 M 17 10 L 18.5 9" />
                </g>
            </svg>
        </div>`;
        iSize = [24, 24]; 
        iAnchor = [12, 12];
    } else if (role === 'starlink') {
        // 星链：20x20 深色科技圆点，故障联动报警
        const slColor = theme.starlink; 
        
        iconHtml = `<div class="${animClass}" style="width: 20px; height: 20px; background: ${slColor}; border-radius: 50%; display: flex; align-items: center; justify-content: center; font-size: 11px; color: white; border: 1.5px solid white; box-shadow: 0 1px 4px rgba(0,0,0,0.4);">🛰️</div>`;
        iSize = [20, 20]; 
        iAnchor = [10, 10];
    } else if (role === 'pppoe_onu') {
        // PPPoE ONU
        const dotColor = theme.pppoe;
        const glowHtml = theme.level === THEME_LEVELS.CRITICAL ? `<div class="${animClass}" style="position: absolute; top: 1px; left: 1px; width: 15px; height: 15px; background: ${dotColor}; border-radius: 50%;"></div>` : '';
        iconHtml = `<div style="position: relative; width: 17px; height: 24px;">
            ${glowHtml}
            <svg width="17" height="24" viewBox="0 0 24 32" style="position: absolute; top: 0; left: 0; filter: drop-shadow(0px 2px 3px rgba(0,0,0,0.4)); z-index: 2;">
                <path d="M12 2C6.48 2 2 6.48 2 12c0 6 10 18 10 18s10-12 10-18c0-5.52-4.48-10-10-10z" fill="${dotColor}" stroke="white" stroke-width="2"/>
                <g transform="translate(12, 13.5) scale(0.78) translate(-12, -12)">
                    <path d="M12 18l2.4-1.6c-0.67-0.5-1.5-0.8-2.4-0.8s-1.73 0.3-2.4 0.8L12 18zM12 10c-1.8 0-3.46 0.6-4.8 1.6l1.2 1.6c1.03-0.75 2.29-1.2 3.6-1.2s2.57 0.45 3.6 1.2l1.2-1.6c-1.34-1-3-1.6-4.8-1.6zM12 6c-3.1 0-5.9 1.1-8.1 3l1.2 1.6c1.8-1.4 4.15-2.2 6.9-2.2s5.1 0.8 6.9 2.2l1.2-1.6c-2.2-1.9-5-3-8.1-3z" fill="white"/>
                </g>
            </svg>
        </div>`;
        iSize = [17, 24]; 
        iAnchor = [8, 23];
    } else {
        // Hotspot ONU 接入节点
        const dotColor = theme.hotspot;
        const glowHtml = theme.level === THEME_LEVELS.CRITICAL ? `<div class="${animClass}" style="position: absolute; top: 1px; left: 1px; width: 15px; height: 15px; background: ${dotColor}; border-radius: 50%;"></div>` : '';
        
        iconHtml = `<div style="position: relative; width: 17px; height: 24px;">
            ${glowHtml}
            <svg width="17" height="24" viewBox="0 0 24 32" style="position: absolute; top: 0; left: 0; filter: drop-shadow(0px 2px 3px rgba(0,0,0,0.4)); z-index: 2;">
                <path d="M12 2C6.48 2 2 6.48 2 12c0 6 10 18 10 18s10-12 10-18c0-5.52-4.48-10-10-10z" fill="${dotColor}" stroke="white" stroke-width="2"/>
                <g transform="translate(12, 13.5) scale(0.78) translate(-12, -12)">
                    <path d="M12 18l2.4-1.6c-0.67-0.5-1.5-0.8-2.4-0.8s-1.73 0.3-2.4 0.8L12 18zM12 10c-1.8 0-3.46 0.6-4.8 1.6l1.2 1.6c1.03-0.75 2.29-1.2 3.6-1.2s2.57 0.45 3.6 1.2l1.2-1.6c-1.34-1-3-1.6-4.8-1.6zM12 6c-3.1 0-5.9 1.1-8.1 3l1.2 1.6c1.8-1.4 4.15-2.2 6.9-2.2s5.1 0.8 6.9 2.2l1.2-1.6c-2.2-1.9-5-3-8.1-3z" fill="white"/>
                </g>
            </svg>
        </div>`;
        iSize = [17, 24]; 
        iAnchor = [8, 23]; // 锚点精确对齐缩小后的针尖
    }

    return { iconHtml, iSize, iAnchor };
}
