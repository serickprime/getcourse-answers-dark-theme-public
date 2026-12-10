// Minimal parser + validator for OpenCode agent Markdown frontmatter.
//
// It is intentionally small: it understands the frontmatter shape this project
// uses (scalar keys plus a `permissions:` list of `action`/`resource`/`effect`
// maps). It exists so tests can assert the configuration structure AND reject
// the obsolete V1 syntax (`permission:` mapping / `bash` action).
//
// OpenCode V2 (confirmed on v2.0.27) uses `permissions` (plural) with `action`,
// `resource`, `effect`, and the `shell` action name. The legacy V1 `permission`
// mapping and `bash` key are still accepted for backward compatibility but
// cannot express ordered wildcard rules, so this project intentionally uses the
// documented V2 form.

/** @param {string} text @returns {string | null} */
export function extractFrontmatter(text) {
  const match = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(text);
  return match ? match[1] : null;
}

function stripQuotes(value) {
  const trimmed = value.trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    return trimmed.slice(1, -1);
  }
  return trimmed;
}

/** @param {string} frontmatter @returns {string[]} top-level keys, in order */
export function topLevelKeys(frontmatter) {
  const keys = [];
  for (const line of frontmatter.split(/\r?\n/)) {
    const match = /^([A-Za-z_][A-Za-z0-9_-]*):(.*)$/.exec(line);
    if (match) keys.push(match[1]);
  }
  return keys;
}

/** @param {string} frontmatter @returns {string | null} scalar value of a key */
export function scalarValue(frontmatter, key) {
  const re = new RegExp(`^${key}:[ \\t]*(.*)$`, "m");
  const match = re.exec(frontmatter);
  return match ? stripQuotes(match[1]) : null;
}

/**
 * Parse the `permissions:` list into rule objects.
 * @param {string} frontmatter
 * @returns {Array<{action?: string, resource?: string, effect?: string}>}
 */
export function parsePermissions(frontmatter) {
  const lines = frontmatter.split(/\r?\n/);
  const rules = [];
  let inPermissions = false;
  let current = null;

  for (const line of lines) {
    if (/^permissions:\s*$/.test(line)) {
      inPermissions = true;
      continue;
    }
    if (!inPermissions) continue;
    // A new top-level key ends the permissions block.
    if (/^[A-Za-z_][A-Za-z0-9_-]*:/.test(line)) break;

    const item = /^\s*-\s*([A-Za-z_][A-Za-z0-9_-]*):\s*(.*)$/.exec(line);
    if (item) {
      current = { [item[1]]: stripQuotes(item[2]) };
      rules.push(current);
      continue;
    }
    const field = /^\s+([A-Za-z_][A-Za-z0-9_-]*):\s*(.*)$/.exec(line);
    if (field && current) {
      current[field[1]] = stripQuotes(field[2]);
    }
  }

  return rules;
}

/** Detect permission syntax that belongs to OpenCode V1 and must not be used. */
export function findObsoletePermissionSyntax(frontmatter) {
  const issues = [];
  if (/^\s*permission:\s*($|\{)/m.test(frontmatter)) {
    issues.push("uses the obsolete V1 singular `permission:` mapping (V2 uses a `permissions:` array)");
  }
  if (/(^|[\s,{])bash\s*:/m.test(frontmatter) || /action:\s*["']?bash\b/.test(frontmatter)) {
    issues.push("uses the obsolete V1 `bash` permission key (V2 uses `shell`)");
  }
  return issues;
}

/**
 * Validate a reviewer agent definition.
 * @param {string} text full Markdown file contents
 * @returns {{ok: boolean, errors: string[], permissions: ReturnType<typeof parsePermissions>}}
 */
export function validateReviewerConfig(text) {
  const errors = [];
  const frontmatter = extractFrontmatter(text);

  if (frontmatter === null) {
    return { ok: false, errors: ["missing YAML frontmatter"], permissions: [] };
  }

  const keys = topLevelKeys(frontmatter);
  if (!keys.includes("mode") || scalarValue(frontmatter, "mode") !== "subagent") {
    errors.push('mode must be "subagent"');
  }

  for (const issue of findObsoletePermissionSyntax(frontmatter)) {
    errors.push(issue);
  }

  if (!keys.includes("permissions")) {
    errors.push("missing `permissions:` list (V2 syntax)");
  }

  const permissions = parsePermissions(frontmatter);

  const hasRule = (action, resource, effect) =>
    permissions.some(
      (r) => r.action === action && r.resource === resource && r.effect === effect,
    );

  if (!hasRule("edit", "*", "deny")) {
    errors.push('missing rule: action "edit", resource "*", effect "deny"');
  }
  if (!hasRule("shell", "*", "deny")) {
    errors.push('missing rule: action "shell", resource "*", effect "deny"');
  }
  if (!hasRule("subagent", "*", "deny")) {
    errors.push('missing rule: action "subagent", resource "*", effect "deny"');
  }
  // V2 is "last matching rule wins", so any later edit/shell/wildcard allow
  // would silently reopen writes or shell after the denies above.
  for (const action of ["edit", "shell", "*"]) {
    if (permissions.some((r) => r.action === action && r.effect !== "deny")) {
      errors.push(`strict read-only requires every "${action}" rule to deny`);
    }
  }
  if (permissions.some((r) => r.action === "bash")) {
    errors.push('uses the obsolete "bash" action (V2 uses "shell")');
  }

  return { ok: errors.length === 0, errors, permissions };
}
