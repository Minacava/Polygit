#!/usr/bin/env node
/**
 * Cross-platform test runner: collect files matching *.test.js under test/
 * and pass them to `node --test`. Avoids shell glob/find differences across
 * Linux, macOS, and Windows.
 */
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { spawnSync } from "node:child_process";

function collectTests(dir) {
  /** @type {string[]} */
  const files = [];
  for (const ent of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, ent.name);
    if (ent.isDirectory()) files.push(...collectTests(path));
    else if (ent.name.endsWith(".test.js")) files.push(path);
  }
  return files;
}

const files = collectTests("test").sort();
if (files.length === 0) {
  console.error("No test files found under test/");
  process.exit(1);
}

const result = spawnSync(process.execPath, ["--test", ...files], {
  stdio: "inherit",
});
process.exit(result.status === null ? 1 : result.status);
