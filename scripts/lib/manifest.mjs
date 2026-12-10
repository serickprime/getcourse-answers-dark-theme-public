// Shared manifest loading + validation logic.
//
// This is the single source of truth for what the extension manifest is allowed
// to contain during (and after) bootstrap. It is used by the CLI validator, the
// test suite, and the build script.

import fs from "node:fs";
import path from "node:path";
import { isPng } from "./png.mjs";

/** Permissions the project is allowed to request. Anything else is an error. */
export const APPROVED_PERMISSIONS = ["storage"];

/** Exact content-script match pattern approved for this project. */
export const APPROVED_CONTENT_MATCHES = [
  "https://university.zerocoder.ru/teach/control/answers*",
];

export const MANIFEST_VERSION_RE = /^\d+(\.\d+){0,3}$/;

/** @param {string} file */
export function readJson(file) {
  return JSON.parse(fs.readFileSync(file, "utf8"));
}

/**
 * Validate a parsed MV3 manifest against the project's approved contract.
 * @param {object} manifest
 * @param {{root?: string}} [options]
 * @returns {{ok: boolean, errors: string[], warnings: string[]}}
 */
export function validateManifest(manifest, options = {}) {
  const root = options.root ?? process.cwd();
  const errors = [];
  const warnings = [];

  const exists = (rel) => {
    try {
      return fs.statSync(path.join(root, rel)).isFile();
    } catch {
      return false;
    }
  };

  const requireFile = (rel, label) => {
    if (!rel || typeof rel !== "string") {
      errors.push(`${label} is missing`);
    } else if (!exists(rel)) {
      errors.push(`${label} references a missing file: ${rel}`);
    }
  };

  if (manifest === null || typeof manifest !== "object" || Array.isArray(manifest)) {
    return { ok: false, errors: ["manifest.json must contain a JSON object"], warnings };
  }

  // --- Core MV3 fields -----------------------------------------------------
  if (manifest.manifest_version !== 3) {
    errors.push(`manifest_version must be 3, got ${JSON.stringify(manifest.manifest_version)}`);
  }
  for (const field of ["name", "version", "description"]) {
    if (typeof manifest[field] !== "string" || manifest[field].trim() === "") {
      errors.push(`${field} must be a non-empty string`);
    }
  }
  if (typeof manifest.version === "string" && !MANIFEST_VERSION_RE.test(manifest.version)) {
    errors.push(`version must look like 1.2.3, got ${JSON.stringify(manifest.version)}`);
  }

  // --- Permissions ---------------------------------------------------------
  const permissions = manifest.permissions ?? [];
  if (!Array.isArray(permissions)) {
    errors.push("permissions must be an array when present");
  } else {
    for (const permission of permissions) {
      if (!APPROVED_PERMISSIONS.includes(permission)) {
        errors.push(
          `unapproved permission requested: ${JSON.stringify(permission)} ` +
            `(approved: ${APPROVED_PERMISSIONS.join(", ")})`,
        );
      }
    }
  }

  const hostPermissions = manifest.host_permissions ?? [];
  if (!Array.isArray(hostPermissions)) {
    errors.push("host_permissions must be an array when present");
  } else if (hostPermissions.length > 0) {
    errors.push(
      `host_permissions must stay empty; scope access through content_scripts.matches instead (got ${JSON.stringify(hostPermissions)})`,
    );
  }

  // --- Action / popup ------------------------------------------------------
  if (manifest.action === undefined) {
    warnings.push("action is not defined; the toolbar popup will not be available");
  } else if (typeof manifest.action !== "object" || manifest.action === null) {
    errors.push("action must be an object");
  } else if (manifest.action.default_popup) {
    requireFile(manifest.action.default_popup, "action.default_popup");
  }

  // --- Background ----------------------------------------------------------
  if (manifest.background === undefined) {
    warnings.push("background service worker is not defined");
  } else if (
    typeof manifest.background !== "object" ||
    manifest.background === null ||
    typeof manifest.background.service_worker !== "string"
  ) {
    errors.push("background.service_worker must be a string (MV3 service worker)");
  } else {
    requireFile(manifest.background.service_worker, "background.service_worker");
  }

  // --- Content scripts -----------------------------------------------------
  if (!Array.isArray(manifest.content_scripts) || manifest.content_scripts.length === 0) {
    errors.push("content_scripts must be a non-empty array");
  } else {
    manifest.content_scripts.forEach((entry, index) => {
      const label = `content_scripts[${index}]`;
      if (typeof entry !== "object" || entry === null) {
        errors.push(`${label} must be an object`);
        return;
      }
      if (!Array.isArray(entry.matches) || entry.matches.length === 0) {
        errors.push(`${label}.matches must be a non-empty array`);
      } else {
        for (const match of entry.matches) {
          if (!APPROVED_CONTENT_MATCHES.includes(match)) {
            errors.push(
              `${label}.matches contains a non-approved pattern: ${JSON.stringify(match)} ` +
                `(approved: ${APPROVED_CONTENT_MATCHES.join(", ")})`,
            );
          }
        }
      }
      if (!Array.isArray(entry.js) || entry.js.length === 0) {
        errors.push(`${label}.js must be a non-empty array`);
      } else {
        entry.js.forEach((file) => requireFile(file, `${label}.js`));
      }
      if (entry.css !== undefined) {
        if (!Array.isArray(entry.css) || entry.css.length === 0) {
          errors.push(`${label}.css must be a non-empty array when present`);
        } else {
          entry.css.forEach((file) => requireFile(file, `${label}.css`));
        }
      }
    });
  }

  // --- Icons ---------------------------------------------------------------
  const iconEntries = [];
  if (manifest.icons && typeof manifest.icons === "object") {
    for (const [size, file] of Object.entries(manifest.icons)) {
      iconEntries.push([`icons.${size}`, file]);
    }
  }
  if (manifest.action && typeof manifest.action === "object" && manifest.action.default_icon) {
    if (typeof manifest.action.default_icon === "object") {
      for (const [size, file] of Object.entries(manifest.action.default_icon)) {
        iconEntries.push([`action.default_icon.${size}`, file]);
      }
    } else if (typeof manifest.action.default_icon === "string") {
      iconEntries.push(["action.default_icon", manifest.action.default_icon]);
    }
  }
  if (iconEntries.length === 0) {
    warnings.push("no icons declared");
  }
  for (const [label, file] of iconEntries) {
    if (!exists(file)) {
      errors.push(`${label} references a missing file: ${file}`);
      continue;
    }
    const buf = fs.readFileSync(path.join(root, file));
    if (!isPng(buf)) {
      errors.push(`${label} is not a valid PNG file: ${file}`);
    }
  }

  return { ok: errors.length === 0, errors, warnings };
}

/**
 * Load and validate the project manifest.
 * @param {{root?: string}} [options]
 */
export function loadAndValidate(options = {}) {
  const root = options.root ?? process.cwd();
  const manifestPath = path.join(root, "manifest.json");
  if (!fs.existsSync(manifestPath)) {
    return { ok: false, errors: ["manifest.json not found"], warnings: [], manifest: null };
  }
  let manifest;
  try {
    manifest = readJson(manifestPath);
  } catch (error) {
    return {
      ok: false,
      errors: [`manifest.json is not valid JSON: ${error.message}`],
      warnings: [],
      manifest: null,
    };
  }
  return { ...validateManifest(manifest, { root }), manifest };
}
