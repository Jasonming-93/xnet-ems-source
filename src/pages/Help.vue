<template>
    <div class="help-page container py-3 pb-5">
        <div class="d-flex flex-wrap align-items-center justify-content-between gap-2 mb-3">
            <div>
                <h1 class="h4 fw-bold mb-1">
                    <font-awesome-icon icon="info-circle" class="text-primary me-2" />
                    {{ $t("help_page_title") }}
                </h1>
                <div class="text-muted small">{{ $t("help_page_subtitle") }}</div>
            </div>
            <router-link to="/dashboard" class="btn btn-outline-secondary btn-sm">
                ← {{ $t("Dashboard") }}
            </router-link>
        </div>

        <div class="row g-3">
            <div v-for="(sec, idx) in sections" :key="idx" class="col-12 col-lg-6">
                <div class="shadow-box p-3 p-md-4 h-100 help-card">
                    <h2 class="h6 fw-bold mb-2 text-primary">{{ sec.title }}</h2>
                    <ul class="mb-0 ps-3 small help-list">
                        <li v-for="(item, i) in sec.items" :key="i" class="mb-2">{{ item }}</li>
                    </ul>
                </div>
            </div>
        </div>
    </div>
</template>

<script>
const TUTORIAL_CONTENT = {
    "zh-CN": [
        {
            title: "1. 账号角色与区域权限",
            items: [
                "管理员：拥有全部区域访问权限，可在「设置 → 账户设置」中创建/禁用/删除员工、分配多个可访问区域与扩展权限、重置密码并查看操作审计日志。",
                "运维人员：仅可查看和编辑所分配区域的 ONU 台账、监控、地图坐标与拓扑连线；禁止删除数据、修改系统设置或管理账号。",
                "只读观察员：仅限只读查看所分配区域状态，WinBox/WebFig 远程入口与拖拽编辑自动隐藏。",
            ],
        },
        {
            title: "2. ONU 自动发现、手动录入与部署监控",
            items: [
                "区域 MikroTik 定时上报在线 Hotspot ONU（IP + MAC + 区域名），无冲突的新设备自动进入库存中心（未部署状态）。",
                "同 IP 换 MAC（换机冲突）会进入「待确认发现」列表，由管理员核对后一键确认替换或忽略。",
                "如需手动建档，可在库存中心点「登记设备」手动录入；点击「部署」会自动预填 IP 名称、坐标与默认心跳参数，保存后自动加入状态页对应区域分组。",
            ],
        },
        {
            title: "3. 状态页地图、拓扑连线与拖拽改坐标",
            items: [
                "顶部导航「状态页」仅限登录后访问，按员工授权区域服务端过滤，顶部为交互地图，下方为各区域设备分组，离线设备置顶，点击设备直达详情。",
                "点击地图右上角移动按钮进入拖拽编辑模式，可直接拖动设备图标或区域 MikroTik 根节点修正坐标，松手自动同步至资产台账与监控。",
                "在监控编辑页可选择本区域 MikroTik 根节点或同区域上游设备，并配置 4 芯网线 / 4 芯电源线拓扑链路。",
            ],
        },
        {
            title: "4. Google Earth KML/KMZ 与 CSV 批量导入",
            items: [
                "在库存中心点击「KML/KMZ 导入」，选择目标区域并上传 Google Earth 导出的 .kml 或 .kmz 文件。",
                "系统会先进行预校验（Dry-Run）：按 MAC / IP / 名称匹配同区域已有设备并标记「更新坐标」，未匹配的标记「新建资产」，确认后批量执行并同步地图坐标。",
                "管理员亦可使用「CSV 导入」按模板批量导入资产，导入前同样支持 Dry-Run 预校验与重复检测。",
            ],
        },
        {
            title: "5. 下线判定阈值与故障排查",
            items: [
                "可在「设置 → 常规 → X-NET ONU 下线判定设置」调整默认超时秒数（默认 660 秒）及按区域覆盖阈值（如 Brookside = 90 秒），保存立即生效无需重启。",
                "若单台监控在编辑页手动改过心跳间隔，系统会尊重该单台设置，不被区域默认值覆盖。",
                "当整区断报超过阈值时，库存中心顶部会弹出红色「整区断报告警」，点击区域即可快速定位排查该区域 MikroTik 上行或脚本状态。",
            ],
        },
    ],
    en: [
        {
            title: "1. Accounts, Roles & Regional Access",
            items: [
                "Admin: Full access across all regions. Go to Settings → Employee Accounts to create, disable, delete employees, assign multiple regions, reset passwords, and inspect the Operation Audit Log.",
                "Operator: Can view and edit ONUs, monitors, map coordinates, and topology links ONLY within assigned regions. Cannot delete data, change system settings, or manage accounts.",
                "Viewer: Strictly read-only within assigned regions. WinBox/WebFig remote links and map drag-edit are hidden on both server and UI.",
            ],
        },
        {
            title: "2. ONU Auto-Discovery, Manual Registration & Deployment",
            items: [
                "Regional MikroTik routers periodically report active Hotspot ONUs (IP + MAC + Region). Conflict-free new ONUs are automatically added to Inventory Center as undeployed.",
                "MAC swap conflicts (same IP, new MAC) go to Pending Discovery for manual review and one-click confirmation or ignore.",
                "Use Register Device for manual entry. Clicking Deploy auto-fills IP name, coordinates, and heartbeat defaults, and automatically adds the monitor to its region group on the Status Page.",
            ],
        },
        {
            title: "3. Status Page Map, Topology & Coordinate Dragging",
            items: [
                "Status Pages is an authenticated internal view filtered server-side by your allowed regions: interactive GeoMap on top, region device groups below (offline devices first), click any device for details.",
                "Click the Move button on the map to enter Drag Mode and reposition ONU markers or regional MikroTik roots; coordinates sync automatically to both inventory and monitors.",
                "In Monitor Edit, select the regional MikroTik root or an upstream device in the same region to draw data/power topology links.",
            ],
        },
        {
            title: "4. Google Earth KML/KMZ & CSV Bulk Import",
            items: [
                "In Inventory Center, click KML/KMZ Import, select the target region, and upload a .kml or .kmz file exported from Google Earth.",
                "Preview (Dry-Run) matches existing devices in that region by MAC, IP, or Name to update coordinates (and sync deployed monitors), or creates new inventory assets upon confirmation.",
                "Admins can also use CSV Import with Dry-Run validation and duplicate MAC/SN detection.",
            ],
        },
        {
            title: "5. Offline Thresholds & Troubleshooting",
            items: [
                "Configure default offline seconds (default 660s) and per-region overrides (e.g. Brookside = 90s) under Settings → General → X-NET ONU Offline Threshold. Changes apply immediately without restart.",
                "Custom heartbeat intervals edited on an individual monitor are preserved and respected by the offline watchdog.",
                "If an entire region stops reporting past its threshold, a red stale-region alert banner appears in Inventory Center so you can check the regional MikroTik uplink or script immediately.",
            ],
        },
    ],
    "sw-KE": [
        {
            title: "1. Akaunti, Majukumu na Ruhusa za Maeneo",
            items: [
                "Msimamizi: Ana ufikiaji kamili wa maeneo yote. Nenda Mipangilio → Mipangilio ya Akaunti kuunda, kuzima, kufuta wafanyakazi, kupanga maeneo, kuweka upya nenosiri na kuona Kumbukumbu ya Ukaguzi.",
                "Mwendeshaji: Anaweza kuona na kuhariri ONU, ufuatiliaji, kuratibu za ramani na topolojia katika maeneo aliyopangiwa pekee. Hawezi kufuta data au kubadilisha mipangilio ya mfumo.",
                "Mtazamaji: Kusoma pekee katika maeneo aliyopangiwa. Viungo vya WinBox/WebFig na kusogeza ramani vimefichwa.",
            ],
        },
        {
            title: "2. Ugunduzi wa ONU, Usajili wa Mkono na Kuweka Kazini",
            items: [
                "MikroTik ya kila eneo huripoti Hotspot ONU zilizo mtandaoni (IP + MAC + Eneo). Vifaa vipya visivyo na mgongano huingia Kituo cha Mali kiotomatiki.",
                "Mabadiliko ya MAC kwenye IP ileile huingia orodha ya Ugunduzi Unaosubiri kwa uthibitisho wa msimamizi.",
                "Tumia Sajili Kifaa kuingiza kwa mkono; kubonyeza Weka Kazini hujaza IP, kuratibu na vigezo kiotomatiki na kuongeza kifaa kwenye kundi la eneo lake katika Kurasa za Hali.",
            ],
        },
        {
            title: "3. Ramani ya Hali, Topolojia na Kusogeza Kuratibu",
            items: [
                "Kurasa za Hali ni ukurasa wa ndani unaohitaji kuingia na huchujwa kwa maeneo ya mfanyakazi: Ramani juu, makundi ya vifaa chini (vifaa vilivyokatika huonyeshwa kwanza), bonyeza kifaa kuona maelezo.",
                "Bonyeza kitufe cha Kusogeza kwenye ramani kurekebisha eneo la ONU au MikroTik; kuratibu mpya huhifadhiwa moja kwa moja.",
                "Kwenye kuhariri kifaa unaweza kuchagua MikroTik ya eneo au kifaa cha juu kuunganisha mistari ya data na umeme.",
            ],
        },
        {
            title: "4. Kuleta KML/KMZ ya Google Earth na CSV kwa Pamoja",
            items: [
                "Katika Kituo cha Mali bonyeza Leta KML/KMZ, chagua eneo lengwa kisha pakia faili ya .kml au .kmz kutoka Google Earth.",
                "Hakiki (Dry-Run) hulinganisha vifaa vilivyopo kwa MAC, IP au Jina ili kusasisha kuratibu, na vifaa vipya huundwa baada ya kuthibitisha.",
                "Wasimamizi wanaweza pia kutumia Leta CSV na uhakiki wa awali.",
            ],
        },
        {
            title: "5. Muda wa Kukatika na Utatuzi wa Hitilafu",
            items: [
                "Rekebisha sekunde za kukatika (chaguo-msingi 660s) na maeneo maalum (mf. Brookside = 90s) chini ya Mipangilio → Jumla. Mabadiliko hufanya kazi mara moja bila kuwasha upya.",
                "Muda wa mpigo uliobadilishwa kwenye kifaa kimoja huheshimiwa na mfumo.",
                "Eneo zima likiacha kuripoti, arifa nyekundu huonekana Kituo cha Mali ili kukagua muunganisho wa MikroTik ya eneo hilo.",
            ],
        },
    ],
};

export default {
    name: "Help",
    computed: {
        sections() {
            const raw = this.$root?.language || this.$i18n?.locale || localStorage.locale || "en";
            const loc = String(raw || "en").trim();
            if (TUTORIAL_CONTENT[loc]) {
                return TUTORIAL_CONTENT[loc];
            }
            if (loc.toLowerCase().startsWith("zh")) {
                return TUTORIAL_CONTENT["zh-CN"];
            }
            if (loc.toLowerCase().startsWith("sw")) {
                return TUTORIAL_CONTENT["sw-KE"];
            }
            return TUTORIAL_CONTENT.en;
        },
    },
};
</script>

<style scoped lang="scss">
.help-card {
    border-radius: 12px;
}

.help-list li {
    line-height: 1.6;
}
</style>
