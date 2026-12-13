/**
 * X-NET EMS — Theme System (视觉设计系统)
 * ============================================================
 * 职责：专职负责全系统基于状态或角色的 UI 视觉映射。
 *
 * 核心逻辑：
 * 1. 接收单纯的语义状态 (up / down / warning / degraded 等)。
 * 2. 映射到视觉设计系统定义的级别 (Theme Level)。
 * 3. 返回包含所有颜色值、CSS 动画类和图标资产引用的 UI 配置。
 *
 * 优势：状态引擎与 UI 表现彻底分离，即使在移动端或纯文本邮件告警中
 * 复用状态引擎，也不会带入任何无用的 CSS 颜色代码。
 * @module design/themeSystem
 */

export const THEME_LEVELS = {
    NORMAL:      'normal',
    CRITICAL:    'critical',
    WARNING:     'warning',
    MAINTENANCE: 'maintenance',
    PENDING:     'pending',
    PAUSED:      'paused',
};

const UI_PALETTE = {
    [THEME_LEVELS.NORMAL]: {
        level: THEME_LEVELS.NORMAL,
        pulseClass: '',
        i18nKey: 'node_normal',
        badgeColor: '#198754',
        flowColor: '#28a745',
        switch: { top: '#697eb5', left: '#43528b', right: '#303960' },
        router: { body: '#146c43', top: '#198754' },
        starlink: '#1e1e2d',
        pppoe: '#1a5c1a',
        pppoeCustomer: '#7c3aed',
        hotspot: '#5cb85c',
        power: '#198754',
        bridge: '#818cf8',
    },
    [THEME_LEVELS.CRITICAL]: {
        level: THEME_LEVELS.CRITICAL,
        pulseClass: 'xnet-anim-down',
        i18nKey: 'node_abnormal',
        badgeColor: '#dc3545',
        flowColor: '#dc3545',
        switch: { top: '#e4606d', left: '#dc3545', right: '#b02a37' },
        router: { body: '#dc3545', top: '#e4606d' },
        starlink: '#dc3545',
        pppoe: '#8b0000',
        pppoeCustomer: '#e11d48',
        hotspot: '#dc3545',
        power: '#dc3545',
        bridge: '#dc2626',
    },
    [THEME_LEVELS.WARNING]: {
        level: THEME_LEVELS.WARNING,
        pulseClass: 'xnet-anim-warning', 
        i18nKey: 'node_warning',
        badgeColor: '#ffc107',
        flowColor: '#ffc107',
        switch: { top: '#ffd84d', left: '#ffc107', right: '#cc9a06' },
        router: { body: '#ffc107', top: '#ffd84d' },
        starlink: '#ffc107',
        pppoe: '#997300',
        pppoeCustomer: '#d97706',
        hotspot: '#ffc107',
        power: '#ffc107',
        bridge: '#f59e0b',
    },
    [THEME_LEVELS.MAINTENANCE]: {
        level: THEME_LEVELS.MAINTENANCE,
        pulseClass: '',
        i18nKey: 'node_maintenance',
        badgeColor: '#0dcaf0',
        flowColor: '#0dcaf0',
        switch: { top: '#67e8f9', left: '#0dcaf0', right: '#0891b2' },
        router: { body: '#0dcaf0', top: '#67e8f9' },
        starlink: '#0dcaf0',
        pppoe: '#0891b2',
        pppoeCustomer: '#0891b2',
        hotspot: '#0dcaf0',
        power: '#0dcaf0',
        bridge: '#0dcaf0',
    },
    [THEME_LEVELS.PENDING]: {
        level: THEME_LEVELS.PENDING,
        pulseClass: '',
        i18nKey: 'node_pending',
        badgeColor: '#fd7e14',
        flowColor: '#fd7e14',
        switch: { top: '#fdba74', left: '#fd7e14', right: '#ea580c' },
        router: { body: '#fd7e14', top: '#fdba74' },
        starlink: '#fd7e14',
        pppoe: '#c2410c',
        pppoeCustomer: '#9333ea',
        hotspot: '#fd7e14',
        power: '#fd7e14',
        bridge: '#fb923c',
    },
    [THEME_LEVELS.PAUSED]: {
        level: THEME_LEVELS.PAUSED,
        pulseClass: '',
        i18nKey: 'node_paused',
        badgeColor: '#6c757d',
        flowColor: '#6c757d',
        switch: { top: '#9ca3af', left: '#6c757d', right: '#4b5563' },
        router: { body: '#6c757d', top: '#9ca3af' },
        starlink: '#6c757d',
        pppoe: '#4b5563',
        pppoeCustomer: '#64748b',
        hotspot: '#6c757d',
        power: '#6c757d',
        bridge: '#9ca3af',
    },
};

/**
 * 将语义状态转换为视觉主题等级
 * @param {string} semanticStatus - 语义状态 (up/down/warning 等)
 * @returns {string} 对应的视觉等级
 */
export function resolveThemeLevel(semanticStatus) {
    const s = String(semanticStatus);
    switch (s) {
        case '1':
        case 'up': return THEME_LEVELS.NORMAL;
        case '0':
        case 'down': return THEME_LEVELS.CRITICAL;
        case '2':
        case 'maintenance': return THEME_LEVELS.MAINTENANCE;
        case '3':
        case 'pending': return THEME_LEVELS.PENDING;
        case '-1':
        case 'paused': return THEME_LEVELS.PAUSED;
        case 'warning':
        case 'degraded': return THEME_LEVELS.WARNING;
        default: return THEME_LEVELS.WARNING;
    }
}

/**
 * 【核心入口】获取对应状态的完整视觉主题配置
 * @param {string|object} state - 传入单纯的语义字符串，或者 statusEngine 返回的 state 对象
 * @returns {object} 主题系统调色板配置
 */
export function getTheme(state) {
    const semanticStatus = (state && typeof state === 'object') ? state.semantic : state;
    const level = resolveThemeLevel(semanticStatus);
    return UI_PALETTE[level] || UI_PALETTE[THEME_LEVELS.WARNING];
}

/**
 * 专门用于连线流等高级别的视觉继承，直接通过等级字符串获取配置
 * @param {string} level - 视觉等级
 */
export function getThemeByLevel(level) {
    return UI_PALETTE[level] || UI_PALETTE[THEME_LEVELS.WARNING];
}
