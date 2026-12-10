#!/usr/bin/env node
// Build the loadable extension into dist/.
//
// Chrome's "Load unpacked" flow consumes a directory, so this build copies the
// runtime files (manifest.json, src/, icons/) into dist/ and verifies the
// result. No bundling, transpiling, or minification is performed.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadAndValidate } from "./lib/manifest.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

/** @type {string[]} */
const RUNTIME_PATHS = ["manifest.json", "src", "icons"];

/**
 * @param {{root?: string, outDir?: string, quiet?: boolean}} [options]
 * @returns {{outDir: string, files: string[]}}
 */
export function build(options = {}) {
  const root = options.root ?? ROOT;
  const outDir = options.outDir ?? path.join(root, "dist");
  const log = options.quiet ? () => {} : (msg) => console.log(msg);

  const validation = loadAndValidate({ root });
  if (!validation.ok) {
    throw new Error(
      `manifest validation failed:\n${validation.errors.map((e) => `  - ${e}`).join("\n")}`,
    );
  }

  assertSafeOutputDir(root, outDir);
  removeTree(outDir);
  fs.mkdirSync(outDir, { recursive: true });

  for (const rel of RUNTIME_PATHS) {
    const from = path.join(root, rel);
    if (!fs.existsSync(from)) {
      throw new Error(`missing runtime path: ${rel}`);
    }
    copyTree(from, path.join(outDir, rel));
  }

  // Fail loudly if the copied manifest is missing or no longer valid.
  const outManifest = path.join(outDir, "manifest.json");
  if (!fs.existsSync(outManifest)) {
    throw new Error("build output is missing manifest.json");
  }
  const emitted = loadAndValidate({ root: outDir });
  if (!emitted.ok) {
    throw new Error(
      `build output manifest is invalid:\n${emitted.errors.map((e) => `  - ${e}`).join("\n")}`,
    );
  }

  const files = listFiles(outDir);
  log(`built ${files.length} files into ${path.relative(root, outDir) || "."}`);
  for (const file of files) {
    log(`  ${file}`);
  }

  return { outDir, files };
}

function listFiles(dir, base = dir) {
  const result = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      result.push(...listFiles(full, base));
    } else {
      result.push(path.relative(base, full).split(path.sep).join("/"));
    }
  }
  return result.sort();
}

// Refuse to wipe a directory that contains the project itself. build() deletes
// outDir wholesale and is exported, so guard against being handed the project
// root or one of its ancestors (an accidental `build({ outDir: root })` would
// erase the repository before anything is copied).
function assertSafeOutputDir(root, outDir) {
  const rel = path.relative(outDir, root);
  const outDirContainsRoot =
    rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
  if (outDirContainsRoot) {
    throw new Error(
      `refusing to delete an output directory that contains the project root: ${outDir}`,
    );
  }
}

// Recursive delete implemented with readdir/unlink/rmdir instead of
// fs.rmSync. On this platform fs.rmSync silently does nothing when the path
// contains a non-ASCII directory name (same bug family as the fs.cpSync crash
// below) — it reports success but leaves every file in place. That would let
// stale files survive a rebuild in dist/ and ship to Chrome. unlinkSync and
// rmdirSync work correctly on such paths.
export function removeTree(dir) {
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch (error) {
    if (error.code === "ENOENT") return;
    throw error;
  }
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      removeTree(full);
    } else {
      fs.unlinkSync(full);
    }
  }
  fs.rmdirSync(dir);
}

// Recursive copy implemented with readdir/copyFile instead of fs.cpSync.
// fs.cpSync currently crashes natively (STATUS_STACK_BUFFER_OVERRUN) on this
// platform when the source path contains non-ASCII characters, and this project
// lives under a non-ASCII path.
function copyTree(from, to) {
  const stat = fs.statSync(from);
  if (stat.isDirectory()) {
    fs.mkdirSync(to, { recursive: true });
    for (const entry of fs.readdirSync(from, { withFileTypes: true })) {
      copyTree(path.join(from, entry.name), path.join(to, entry.name));
    }
  } else if (stat.isFile()) {
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.copyFileSync(from, to);
  } else {
    throw new Error(`unsupported file type during copy: ${from}`);
  }
}

const invokedPath = process.argv[1] ? path.resolve(process.argv[1]) : "";
if (invokedPath && invokedPath === fileURLToPath(import.meta.url)) {
  try {
    build();
  } catch (error) {
    console.error(`build failed: ${error.message}`);
    process.exit(1);
  }
}
