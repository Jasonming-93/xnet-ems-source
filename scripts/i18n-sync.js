/**
 * i18n Sync and Audit Tool
 * 
 * Synchronizes all language files based on a master language file (en.json).
 * Automatically adds missing keys, removes unused keys, and formats the files.
 * Generates an audit report in i18n-audit-report.md.
 */

const fs = require('fs');
const path = require('path');

const LANG_DIR = path.join(__dirname, '../src/lang');
const MASTER_LANG = 'en.json';
const REPORT_FILE = path.join(__dirname, '../i18n-audit-report.md');

function loadJSON(filePath) {
    try {
        return JSON.parse(fs.readFileSync(filePath, 'utf8'));
    } catch (e) {
        console.error(`Error parsing ${filePath}:`, e);
        return null;
    }
}

function saveJSON(filePath, data) {
    fs.writeFileSync(filePath, JSON.stringify(data, null, 4) + '\n', 'utf8');
}

function syncObject(master, target, path = '', report) {
    const synced = {};
    let added = 0;
    let removed = 0;
    
    // Check for added keys (exist in master but not in target)
    for (const key of Object.keys(master)) {
        const fullPath = path ? `${path}.${key}` : key;
        
        if (!(key in target)) {
            // Key is missing in target
            synced[key] = master[key];
            report.missingKeys.push({ path: fullPath, default: master[key] });
            added++;
        } else if (typeof master[key] === 'object' && master[key] !== null && !Array.isArray(master[key])) {
            // Nested object
            if (typeof target[key] !== 'object' || target[key] === null || Array.isArray(target[key])) {
                report.typeChanges.push({ path: fullPath, from: typeof target[key], to: 'object' });
                target[key] = {};
            }
            const { synced: nestedSynced, added: nestedAdded, removed: nestedRemoved } = syncObject(master[key], target[key], fullPath, report);
            synced[key] = nestedSynced;
            added += nestedAdded;
            removed += nestedRemoved;
        } else {
            // Key exists and is primitive
            if (typeof target[key] !== typeof master[key]) {
                 report.typeChanges.push({ path: fullPath, from: typeof target[key], to: typeof master[key] });
            }
            synced[key] = target[key];
        }
    }
    
    // Check for removed keys (exist in target but not in master)
    for (const key of Object.keys(target)) {
        const fullPath = path ? `${path}.${key}` : key;
        if (!(key in master)) {
            // Key exists in target but not in master (unused)
            // Note: Uptime Kuma has languageName which might be missing in some places, 
            // but we'll allow it or log it as unused.
            report.unusedKeys.push(fullPath);
            removed++;
            // We DO NOT add it to synced, thereby removing it from the output
        }
    }
    
    return { synced, added, removed };
}

async function main() {
    console.log('Starting i18n synchronization...');
    
    if (!fs.existsSync(LANG_DIR)) {
        console.error('Language directory not found:', LANG_DIR);
        process.exit(1);
    }
    
    const files = fs.readdirSync(LANG_DIR).filter(f => f.endsWith('.json'));
    
    if (!files.includes(MASTER_LANG)) {
        console.error('Master language file not found:', MASTER_LANG);
        process.exit(1);
    }
    
    const masterPath = path.join(LANG_DIR, MASTER_LANG);
    const masterData = loadJSON(masterPath);
    
    if (!masterData) {
        console.error('Failed to load master language data');
        process.exit(1);
    }
    
    const totalKeys = Object.keys(masterData).length; // Rough count if flat
    
    let totalAdded = 0;
    let totalRemoved = 0;
    
    let reportContent = `# i18n Audit & Sync Report\n\n`;
    reportContent += `Generated at: ${new Date().toISOString()}\n\n`;
    reportContent += `- **Total Languages**: ${files.length}\n`;
    reportContent += `- **Master Language**: ${MASTER_LANG}\n`;
    reportContent += `- **Total Keys (Master)**: ${totalKeys}\n\n`;
    
    reportContent += `## Synchronization Results\n\n`;
    
    for (const file of files) {
        if (file === MASTER_LANG) continue;
        
        const filePath = path.join(LANG_DIR, file);
        const targetData = loadJSON(filePath);
        
        if (!targetData) continue;
        
        const fileReport = {
            missingKeys: [],
            unusedKeys: [],
            typeChanges: []
        };
        
        const { synced, added, removed } = syncObject(masterData, targetData, '', fileReport);
        
        // Save the synchronized file
        if (added > 0 || removed > 0 || fileReport.typeChanges.length > 0) {
            saveJSON(filePath, synced);
            console.log(`Synced ${file}: +${added} -${removed} ~${fileReport.typeChanges.length}`);
        }
        
        totalAdded += added;
        totalRemoved += removed;
        
        if (fileReport.missingKeys.length > 0 || fileReport.unusedKeys.length > 0 || fileReport.typeChanges.length > 0) {
            reportContent += `### ${file}\n`;
            if (fileReport.missingKeys.length > 0) {
                reportContent += `**Missing Keys Added (${fileReport.missingKeys.length}):**\n`;
                fileReport.missingKeys.slice(0, 10).forEach(k => reportContent += `- \`${k.path}\`\n`);
                if (fileReport.missingKeys.length > 10) reportContent += `- *...and ${fileReport.missingKeys.length - 10} more*\n`;
            }
            if (fileReport.unusedKeys.length > 0) {
                reportContent += `**Unused Keys Removed (${fileReport.unusedKeys.length}):**\n`;
                fileReport.unusedKeys.slice(0, 10).forEach(k => reportContent += `- \`${k}\`\n`);
                if (fileReport.unusedKeys.length > 10) reportContent += `- *...and ${fileReport.unusedKeys.length - 10} more*\n`;
            }
            if (fileReport.typeChanges.length > 0) {
                reportContent += `**Type Changes (${fileReport.typeChanges.length}):**\n`;
                fileReport.typeChanges.forEach(k => reportContent += `- \`${k.path}\`: ${k.from} -> ${k.to}\n`);
            }
            reportContent += '\n';
        }
    }
    
    // Hardcoded text scan (basic)
    console.log('Scanning for hardcoded texts...');
    const srcDir = path.join(__dirname, '../src');
    const hardcodedReport = scanHardcodedTexts(srcDir);
    
    reportContent += `## Summary\n\n`;
    reportContent += `- Total Missing Keys Added: ${totalAdded}\n`;
    reportContent += `- Total Unused Keys Removed: ${totalRemoved}\n\n`;
    
    reportContent += `## Hardcoded Text Audit\n\n`;
    if (hardcodedReport.length === 0) {
        reportContent += `No obvious hardcoded texts found in template files.\n`;
    } else {
        for (const report of hardcodedReport) {
            reportContent += `### ${report.file}\n`;
            report.lines.forEach(line => {
                reportContent += `- Line ${line.line}: \`${line.text}\`\n`;
            });
            reportContent += '\n';
        }
    }
    
    fs.writeFileSync(REPORT_FILE, reportContent, 'utf8');
    console.log(`\nSynchronization complete!`);
    console.log(`Total Added: ${totalAdded}`);
    console.log(`Total Removed: ${totalRemoved}`);
    console.log(`Audit report generated at: ${REPORT_FILE}`);
}

function scanHardcodedTexts(dir) {
    const results = [];
    if (!fs.existsSync(dir)) return results;
    
    const scanDir = (currentDir) => {
        const files = fs.readdirSync(currentDir);
        for (const file of files) {
            const fullPath = path.join(currentDir, file);
            const stat = fs.statSync(fullPath);
            if (stat.isDirectory()) {
                scanDir(fullPath);
            } else if (file.endsWith('.vue') || file.endsWith('.js') || file.endsWith('.ts')) {
                const content = fs.readFileSync(fullPath, 'utf8');
                // Basic heuristic: look for <button>Text</button> or <div>Text</div> 
                // that doesn't use {{ }} binding or $t. This is very basic and meant as a starting point.
                const lines = content.split('\n');
                const fileResults = [];
                lines.forEach((line, index) => {
                    // Match HTML tags with text inside, but not containing {{ or }} or < or >
                    const match = line.match(/>([^<>{}\n]+)</);
                    if (match) {
                        const text = match[1].trim();
                        // Ignore empty text, pure numbers, or common punctuation
                        if (text && !/^[\d\W]+$/.test(text) && text.length > 2) {
                            // Filter out typical Vue template syntax noise
                            if (!text.includes('v-if') && !text.includes('v-for')) {
                                fileResults.push({ line: index + 1, text });
                            }
                        }
                    }
                });
                if (fileResults.length > 0) {
                    // Only store relative path
                    results.push({
                        file: path.relative(path.join(__dirname, '..'), fullPath),
                        lines: fileResults
                    });
                }
            }
        }
    };
    
    scanDir(dir);
    return results;
}

main().catch(console.error);
