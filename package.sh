#!/bin/bash
# Assembles the browser extension from its own files plus the shared page reader.
set -euo pipefail
cd "$(dirname "$0")"
rm -rf dist/extension && mkdir -p dist/extension
cp extension/* dist/extension/; cp web/core.js web/vendor/Readability.js dist/extension/
# Firefox: the same files with a manifest it accepts, plus a zip to send to Mozilla for signing.
rm -rf dist/extension-firefox dist/stash-firefox.zip && cp -R dist/extension dist/extension-firefox
node - <<'JS'
const fs = require('fs'), f = 'dist/extension-firefox/manifest.json', m = JSON.parse(fs.readFileSync(f));
m.background = { scripts: ['core.js', 'background.js'] };
m.action.default_area = 'navbar';
m.host_permissions = m.content_scripts[0].matches;
m.commands._execute_action.suggested_key = { default: 'Alt+Shift+S' }; // Firefox takes screenshots with Ctrl/Cmd+Shift+S
m.browser_specific_settings = { gecko: { id: 'stash@stash.reader', strict_min_version: '140.0', data_collection_permissions: { required: ['browsingActivity', 'websiteContent', 'authenticationInfo'] } } };
fs.writeFileSync(f, JSON.stringify(m, null, 2) + '\n');
JS
(cd dist/extension-firefox && zip -qrX ../stash-firefox.zip .)
