const { describe, it, before } = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");

describe("MapPopup Helpers & Template Invariants", () => {
    let helpers;

    before(async () => {
        helpers = await import("../../src/utils/mapPopupHelpers.js");
    });

    it("hides Data Link / Power Link when empty, null, or 'None'", () => {
        assert.strictEqual(helpers.hasConfiguredLink(null), false);
        assert.strictEqual(helpers.hasConfiguredLink(undefined), false);
        assert.strictEqual(helpers.hasConfiguredLink(""), false);
        assert.strictEqual(helpers.hasConfiguredLink("   "), false);
        assert.strictEqual(helpers.hasConfiguredLink("none"), false);
        assert.strictEqual(helpers.hasConfiguredLink("None"), false);
        assert.strictEqual(helpers.hasConfiguredLink("  NONE  "), false);

        assert.strictEqual(helpers.hasConfiguredLink("cat6"), true);
        assert.strictEqual(helpers.hasConfiguredLink("fiber_sm"), true);
        assert.strictEqual(helpers.hasConfiguredLink("ac_220v"), true);
    });

    it("maps monitor online status codes accurately", () => {
        assert.deepStrictEqual(helpers.getPopupStatusInfo(1), {
            i18nKey: "Up",
            fallback: "Up",
            cls: "status-up",
            isOffline: false,
        });
        assert.deepStrictEqual(helpers.getPopupStatusInfo(0), {
            i18nKey: "Down",
            fallback: "Down",
            cls: "status-down",
            isOffline: true,
        });
        assert.strictEqual(helpers.getPopupStatusInfo(2).i18nKey, "Pending");
        assert.strictEqual(helpers.getPopupStatusInfo(3).i18nKey, "Maintenance");
        assert.strictEqual(helpers.getPopupStatusInfo(null).i18nKey, "Unknown");
    });

    it("formats read-only coordinates and last-seen timestamps", () => {
        assert.strictEqual(helpers.formatPopupCoords(-1.2921, 36.8219, 5), "-1.29210, 36.82190");
        assert.strictEqual(helpers.formatPopupCoords("-1.292100", "36.821900", 6), "-1.292100, 36.821900");
        assert.strictEqual(helpers.formatPopupCoords(null, 36.8219), "—");
        assert.strictEqual(helpers.formatPopupCoords("", ""), "—");

        const now = Date.parse("2026-12-13T12:00:00Z");
        const fresh = helpers.formatPopupLastSeen("2026-12-13 11:58:00", { status: 1, isZh: true, nowMs: now });
        assert.strictEqual(fresh.relative, "2分钟前");
        assert.strictEqual(fresh.raw, "2026-12-13 11:58:00");
        assert.strictEqual(fresh.isAlert, false);

        const offline = helpers.formatPopupLastSeen("2026-12-13 11:58:00", { status: 0, isZh: true, nowMs: now });
        assert.strictEqual(offline.isAlert, true);

        const stale = helpers.formatPopupLastSeen("2026-12-13T11:40:00Z", { status: 1, isZh: false, nowMs: now });
        assert.strictEqual(stale.relative, "20m ago");
        assert.strictEqual(stale.isAlert, true);

        assert.strictEqual(helpers.formatPopupLastSeen(null), null);
    });

    it("enforces MapPopup.vue template invariants (no coordinate inputs, single Admin Dashboard, conditional links, full IP title)", () => {
        const vuePath = path.resolve(__dirname, "../../src/components/map/MapPopup.vue");
        const content = fs.readFileSync(vuePath, "utf8");
        const templateMatch = content.match(/<template>([\s\S]*)<\/template>/);
        assert.ok(templateMatch, "MapPopup.vue must contain <template>");
        const template = templateMatch[1];

        // 1) Admin Dashboard appears exactly once
        const adminMatches = template.match(/admin_dashboard/g) || [];
        assert.strictEqual(adminMatches.length, 1, `Expected 1 admin_dashboard in template, got ${adminMatches.length}`);

        // 2) No <input> elements inside MapPopup (coordinates are read-only)
        assert.strictEqual(/<input\b/i.test(template), false, "MapPopup.vue must not contain <input> elements");

        // 3) Data Link & Power Link rows guarded by v-if
        assert.ok(template.includes('v-if="hasDataLink"'), "Data Link row must be guarded by v-if=\"hasDataLink\"");
        assert.ok(template.includes('v-if="hasPowerLink"'), "Power Link row must be guarded by v-if=\"hasPowerLink\"");

        // 4) Full IP header (no max-width: 55% ellipsis truncation)
        assert.strictEqual(content.includes("max-width: 55%"), false, "Title must not truncate with max-width: 55%");

        // 5) Online status and last report rendered
        assert.ok(template.includes("statusText"), "Online status must be rendered");
        assert.ok(template.includes("lastSeenDisplay"), "Last report must be rendered when available");
    });
});
