#!/bin/sh
# Rebuild, reload the plugin in the test Obsidian, install the mock API, and open the demo note.
set -e
cd "$(dirname "$0")/.."
node esbuild.config.mjs production >/dev/null
node e2e/cdp.mjs eval '
await app.plugins.disablePlugin("linear");
await app.plugins.enablePlugin("linear");
'"$(cat e2e/mock.js)"'
await plugin.syncWorkspace(true);
const leaf = app.workspace.getLeavesOfType("markdown")[0] ?? app.workspace.getLeaf(true);
await leaf.openFile(app.vault.getFileByPath("Linear demo.md"), { state: { mode: "'"${1:-source}"'" } });
app.workspace.setActiveLeaf(leaf, { focus: true });
leaf.view.editor.setCursor({ line: 0, ch: 0 });
await new Promise(r => setTimeout(r, 1200));
return "teams=" + plugin.settings.teamKeys + " calls=" + window.__linearCalls.length;'
