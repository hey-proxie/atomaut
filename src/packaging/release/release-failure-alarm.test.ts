/**
 * This file runs against a recorded project: the host file is set first, and the tool is imported after it, dynamically.
 */
import assert from "node:assert/strict";
import { cpSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, afterEach, test } from "node:test";
import { fileURLToPath } from "node:url";

import { forgetActivation } from "../../plugins/active.ts";

afterEach(() => forgetActivation());

const SCRATCH = mkdtempSync(join(tmpdir(), "release-failure-alarm-"));
after(() => rmSync(SCRATCH, { recursive: true, force: true }));
const PROJECT = join(SCRATCH, "project");
cpSync(fileURLToPath(new URL("../fixtures/org-health/project", import.meta.url)), PROJECT, { recursive: true });
const HOST_FILE = join(SCRATCH, "host.json");
writeFileSync(HOST_FILE, JSON.stringify({ schema: 1, home: SCRATCH, binDir: join(SCRATCH, "bin"), primary: "fixture",
  projects: [{ id: "fixture", checkout: PROJECT }],
  gh: { workers: join(SCRATCH, "workers"), leads: join(SCRATCH, "leads"), leadsHeader: [], leadsWorkspaces: [] } }));
process.env.ATOMAUT_HOST = HOST_FILE;

const { firstErrorLine } = await import("../../lib/text/first-error-line.ts");
const ESCAPE = "\u{1B}";
const QUOTE = 'ERR_PNPM_RECURSIVE_EXEC_FIRST_FAIL  Command "changeset" not found';
/** A job log as GitHub prints it: stamped lines, an earlier green step that says "error" in passing, and the failing step with its command echoed. */
const LOG = [
  "2026-10-11T08:42:01.1000000Z ##[group]Run actions/checkout@v4",
  "2026-10-11T08:42:01.2000000Z with:",
  "2026-10-11T08:42:02.0000000Z ##[endgroup]",
  "2026-10-11T08:42:03.0000000Z ##[group]Run pnpm install --frozen-lockfile",
  "2026-10-11T08:42:03.1000000Z pnpm install --frozen-lockfile",
  "2026-10-11T08:42:03.2000000Z ##[endgroup]",
  "2026-10-11T08:42:09.0000000Z Done in 5.1s, 0 errors, 0 warnings",
  "2026-10-11T08:42:09.5000000Z Retrying after a network error (1/3)",
  "2026-10-11T08:42:10.0000000Z ##[group]Run pnpm dlx changeset version  # an error here is not the failure",
  "2026-10-11T08:42:10.1000000Z pnpm exec changeset version || echo \"error: the version step\"",
  "2026-10-11T08:42:10.2000000Z shell: /usr/bin/bash -e {0}",
  "2026-10-11T08:42:10.3000000Z ##[endgroup]",
  `2026-10-11T08:42:11.0000000Z ${ESCAPE}[31m ${QUOTE}${ESCAPE}[39m`,
  "2026-10-11T08:42:11.1000000Z Did you mean \"changesets\"?",
  "2026-10-11T08:42:11.2000000Z ##[error]Process completed with exit code 1.",
  "2026-10-11T08:42:11.3000000Z Post job cleanup.",
].join("\n");

test("the first error line is the failing step's own, not the `##[error]` marker, not an earlier step's retry notice, and not the command echoed above its output", () => {
  assert.deepEqual(firstErrorLine(LOG), { line: QUOTE });
});

test("a log with nothing to quote says why, and a marker with no line before it quotes the marker's text", () => {
  assert.deepEqual(firstErrorLine("##[group]Run x\nplain\n##[endgroup]\nplain"), { unread: "the failed job's log holds no `##[error]` line" });
  assert.deepEqual(firstErrorLine("##[group]Run x\n##[endgroup]\n##[error]Process completed with exit code 2."), { line: "Process completed with exit code 2." });
  const long = firstErrorLine(`##[group]Run x\n##[endgroup]\n${"E".repeat(400)} error\n##[error]x`);
  assert.ok("line" in long && long.line.length === 240, "a line of any length is quoted at 240 characters");
});
