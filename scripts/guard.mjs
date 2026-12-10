#!/usr/bin/env node
// Guard against committing private or sensitive material.
//
// This repository must never contain GetCourse exports, DOM snapshots, student
// information, screenshots, credentials, cookies, or extension signing keys.
// The guard inspects the Git index (only tracked files) so it can run in CI.

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const FORBIDDEN_NAMES = new Set([
  "getcourse-structure.json",
  "cookies.txt",
  ".env",
]);

// Explicit exceptions: a broad pattern below may match these, but they are safe
// and intentionally committable (see .gitignore).
const ALLOWED_NAMES = new Set([
  ".env.example",
]);

// Denylist of private/capture/sensitive patterns mirrored from .gitignore.
// `allow` holds per-pattern exceptions (matched against the file path).
const FORBIDDEN_PATTERNS = [
  { re: /(^|\/)[^/]*structure[^/]*\.json$/i, reason: "private DOM snapshot / structure dump" },
  { re: /\.(pem|key|crx|har)$/i, reason: "key / capture artifact" },
  { re: /(^|\/)(private|captures|raw-exports|screenshots)\//i, reason: "private data directory" },
  { re: /(^|\/)\.env(\..+)?$/i, reason: "environment/secret file" },
  {
    re: /\.(png|jpe?g|gif|webp|bmp|tiff?)$/i,
    reason: "image file outside icons/ (possible screenshot)",
    // Extension icons are legitimate binary assets. If a later task adds other
    // legitimate images, add their directory prefix here.
    allow: [/^icons\//i],
  },
];

const SECRET_PATTERNS = [
  { re: /-----BEGIN [A-Z ]*PRIVATE KEY-----/, reason: "private key material" },
  { re: /gh[pousr]_[A-Za-z0-9]{20,}/, reason: "GitHub token" },
  { re: /AKIA[0-9A-Z]{16}/, reason: "AWS access key id" },
];

const MAX_FILE_BYTES = 2 * 1024 * 1024; // 2 MiB

const TEXT_EXTENSIONS = new Set([
  ".js", ".mjs", ".cjs", ".ts", ".json", ".jsonc", ".md", ".txt", ".yml", ".yaml",
  ".html", ".css", ".gitignore", ".gitattributes", ".sh", ".ps1",
]);

function trackedFiles() {
  const out = execFileSync("git", ["ls-files", "-z"], { encoding: "utf8" });
  return out.split("\0").filter(Boolean);
}

const problems = [];
const files = trackedFiles();

for (const file of files) {
  const parts = file.split("/");
  const base = parts[parts.length - 1];

  if (ALLOWED_NAMES.has(base)) {
    continue;
  }

  if (FORBIDDEN_NAMES.has(base)) {
    problems.push(`${file}: forbidden file name`);
    continue;
  }

  for (const { re, reason, allow } of FORBIDDEN_PATTERNS) {
    if (!re.test(file)) continue;
    if (allow && allow.some((a) => a.test(file))) continue;
    problems.push(`${file}: ${reason}`);
  }
}

if (problems.length > 0) {
  console.error("guard: sensitive/private files are tracked:");
  for (const problem of problems) {
    console.error(`  - ${problem}`);
  }
  process.exit(1);
}

// Content scan for secrets and oversized blobs.
const contentProblems = [];

for (const file of files) {
  let stat;
  try {
    stat = fs.statSync(file);
  } catch {
    continue;
  }
  if (stat.size > MAX_FILE_BYTES) {
    contentProblems.push(`${file}: ${stat.size} bytes exceeds ${MAX_FILE_BYTES} byte limit`);
    continue;
  }

  // Derive the extension from the basename so dotfiles like `.gitignore`
  // (for which path.extname returns "") are still scanned.
  const base = path.basename(file);
  const ext = base.includes(".") ? base.slice(base.lastIndexOf(".")).toLowerCase() : "";
  if (!TEXT_EXTENSIONS.has(ext)) {
    continue;
  }

  const content = fs.readFileSync(file, "utf8");
  for (const { re, reason } of SECRET_PATTERNS) {
    if (re.test(content)) {
      contentProblems.push(`${file}: possible ${reason}`);
    }
  }
}

if (contentProblems.length > 0) {
  console.error("guard: possible secrets or oversized files:");
  for (const problem of contentProblems) {
    console.error(`  - ${problem}`);
  }
  process.exit(1);
}

console.log(`guard: OK (${files.length} tracked files checked)`);
