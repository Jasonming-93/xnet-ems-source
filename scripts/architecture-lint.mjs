import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const SRC_DIR = path.resolve(__dirname, '../src');

// ─────────────────────────────────────────────────────────────
// Simplified 3-Layer Architecture Rules
// Source → coordService + deviceMapper → View
// ─────────────────────────────────────────────────────────────

const RULES = [
    {
        name: 'Rule A: no-store-access-in-view',
        targetFiles: ['components/GeoMap.vue', 'pages/StatusPage.vue', 'pages/GeoMapPage.vue'],
        check: (content) => {
            const errors = [];
            if (/AssetStore\.(getCachedCoords|patchCoords|on|off)/g.test(content)) {
                errors.push('Forbidden direct access to AssetStore in View layer. Use coordService instead.');
            }
            return errors;
        }
    },
    {
        name: 'Rule B: no-external-imports-in-mapper',
        targetFiles: ['adapters/deviceMapper.js'],
        check: (content) => {
            const errors = [];
            const forbidden = [
                { re: /^import.*from.*['"](?:\.\.\/)*stores\//m, label: 'store' },
                { re: /^import.*from.*['"]vue['"]/m, label: 'vue' },
                { re: /^import.*from.*['"]socket\.io/m, label: 'socket' },
                { re: /^import.*from.*['"](?:\.\.\/)*engine\//m, label: 'engine' },
            ];
            forbidden.forEach(({ re, label }) => {
                if (re.test(content)) {
                    errors.push(`deviceMapper must be a pure mapper — forbidden import of "${label}" detected.`);
                }
            });
            return errors;
        }
    },
    {
        name: 'Rule C: enforce-coordService-in-view',
        targetFiles: ['pages/GeoMapPage.vue', 'pages/StatusPage.vue'],
        check: (content) => {
            const errors = [];
            if (!content.includes('resolveCoords')) {
                errors.push('View layer must use resolveCoords() from coordService. Missing import/usage.');
            }
            if (/coordsOverride\s*\?/.test(content)) {
                errors.push('Forbidden fallback coordinate logic. coordService.resolveCoords() is the only source of truth.');
            }
            return errors;
        }
    }
];

// ─────────────────────────────────────────────────────────────
// Scanner
// ─────────────────────────────────────────────────────────────

let hasErrors = false;
console.log('🛡️  X-NET Architecture Compliance Linter');
console.log('──────────────────────────────────────────');

RULES.forEach(rule => {
    rule.targetFiles.forEach(relPath => {
        const filePath = path.resolve(SRC_DIR, relPath);
        if (!fs.existsSync(filePath)) return;

        const content = fs.readFileSync(filePath, 'utf-8');
        const errors = rule.check(content, filePath);

        if (errors.length > 0) {
            hasErrors = true;
            console.error(`\n❌ [${rule.name}] ${relPath}:`);
            errors.forEach(e => console.error(`   → ${e}`));
        }
    });
});

console.log('──────────────────────────────────────────');

if (hasErrors) {
    console.error('\n🚨 ARCHITECTURE VIOLATION — Build blocked.');
    console.error('   See ARCHITECTURE_CONSTITUTION.md for rules.\n');
    process.exit(1);
} else {
    console.log('✅ All architecture constraints passed.\n');
    process.exit(0);
}
