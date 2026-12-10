#!/usr/bin/env node
// CLI: validate the extension manifest against the project contract.
// Exit code 0 = valid, 1 = invalid.

import { loadAndValidate } from "./lib/manifest.mjs";

const { ok, errors, warnings } = loadAndValidate({ root: process.cwd() });

for (const warning of warnings) {
  console.warn(`warning: ${warning}`);
}

if (ok) {
  console.log("manifest.json: OK");
  process.exit(0);
}

console.error("manifest.json: INVALID");
for (const error of errors) {
  console.error(`  - ${error}`);
}
process.exit(1);
