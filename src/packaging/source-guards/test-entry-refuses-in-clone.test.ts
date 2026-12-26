// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- runs node on copies of `scripts/test-entry.ts` in temporary directories, with a stub `rstest` first on PATH, and reads package.json and ci.yml; nothing here reaches `gh` or `herdr`
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { ScratchCheck } from "./test-entry-refuses-in-clone.types.ts";

const TOOL_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const ENTRY = join(TOOL_ROOT, "scripts", "test-entry.ts");
const CI = join(TOOL_ROOT, ".github", "workflows", "ci.yml");
const SUITE_ARGS = "run --config scripts/rstest/rstest.config.ts";
const STUB_EXIT = 3;

/**
 * The laid-out command, copied from the line of `ci.yml` that runs the suite, so the refusal is checked against CI and not against this file's own copy.
 * A change to CI's command fails this test rather than leaving a stale message.
 */
const ciCommand = (readFileSync(CI, "utf8").match(/node_modules\/\.bin\/rstest run --config scripts\/rstest\/rstest\.config\.ts/) ?? [])[0];

/**
 * Copies the entry to `<root>/scripts/test-entry.ts`, under a `package.json` that makes it an ES module the way this tool's own is.
 * @param root the project directory to lay the copy in
 */
function entryAt(root: string): string {
  mkdirSync(join(root, "scripts"), { recursive: true });
  writeFileSync(join(root, "package.json"), '{"type":"module"}\n');
  copyFileSync(ENTRY, join(root, "scripts", "test-entry.ts"));
  return join(root, "scripts", "test-entry.ts");
}

function runEntry(entry: string, scratch: string, extra: Record<string, string> = {}) {
  const environment: Record<string, string> = { ...process.env, PATH: `${stubDirectory(scratch)}${delimiter}${process.env.PATH ?? ""}`, ...extra } as Record<string, string>;
  if (!("ATOMAUT_TOOL_REPO" in extra)) delete environment.ATOMAUT_TOOL_REPO;
  if (!("ATOMAUT_HOST" in extra)) delete environment.ATOMAUT_HOST;
  const child = spawnSync(process.execPath, [entry], { env: environment, encoding: "utf8" });
  return { status: child.status, output: `${child.stdout}${child.stderr}` };
}

/**
 * A stub `rstest` on PATH: it prints the arguments it was given and exits with `STUB_EXIT`.
 * @param scratch the temporary directory the stub is written under
 */
function stubDirectory(scratch: string): string {
  const directory = join(scratch, "bin");
  mkdirSync(directory, { recursive: true });
  writeFileSync(join(directory, "rstest"), `#!/bin/sh\necho STUB rstest "$@"\nexit ${STUB_EXIT}\n`);
  chmodSync(join(directory, "rstest"), 0o755);
  return directory;
}

function withScratchDirectory(prefix: string, check: ScratchCheck): void {
  const scratch = mkdtempSync(join(tmpdir(), prefix));
  try {
    check(scratch);
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

test("pnpm test is the entry, not the suite's command", () => {
  const package_ = JSON.parse(readFileSync(join(TOOL_ROOT, "package.json"), "utf8"));
  assert.equal(package_.scripts.test, "node scripts/test-entry.ts");
});

test("outside a laid project the entry refuses: non-zero, names CI's command and the narrow form, and never starts the suite", () => {
  assert.ok(ciCommand, "ci.yml no longer carries the laid-out suite command this test reads");
  withScratchDirectory("test-entry-clone-", (scratch) => {
    const entry = entryAt(join(scratch, "clone"));
    const { status, output } = runEntry(entry, scratch);
    assert.notEqual(status, 0, output);
    assert.ok(output.includes(ciCommand), `the refusal must name CI's command, read from ci.yml:\n${output}`);
    assert.ok(output.includes(`\npnpm exec rstest ${SUITE_ARGS} <changed test files>`), `the refusal must name the narrow form, with no host to set:\n${output}`);
    assert.ok(!output.includes("STUB"), `the suite must not start from a clone:\n${output}`);
  });
});

test("a laid project by ATOMAUT_TOOL_REPO starts the suite as before, with the same arguments, and passes its exit status through", () => {
  withScratchDirectory("test-entry-env-", (scratch) => {
    const entry = entryAt(join(scratch, "clone"));
    const { status, output } = runEntry(entry, scratch, { ATOMAUT_TOOL_REPO: join(scratch, "checkout") });
    assert.equal(status, STUB_EXIT, output);
    assert.ok(output.includes(`STUB rstest ${SUITE_ARGS}`), output);
  });
});

test("a host declaration by ATOMAUT_HOST (the fixture project CI names) is laid, and starts the suite", () => {
  withScratchDirectory("test-entry-host-", (scratch) => {
    const entry = entryAt(join(scratch, "clone"));
    const { status, output } = runEntry(entry, scratch, { ATOMAUT_HOST: join(scratch, "project", ".agent-org", "host.json") });
    assert.equal(status, STUB_EXIT, output);
    assert.ok(output.includes(`STUB rstest ${SUITE_ARGS}`), output);
  });
});

test("a tool at packages/agent-org under a project is laid even without ATOMAUT_TOOL_REPO, and starts the suite", () => {
  withScratchDirectory("test-entry-path-", (scratch) => {
    const entry = entryAt(join(scratch, "project", "packages", "agent-org"));
    const { status, output } = runEntry(entry, scratch);
    assert.equal(status, STUB_EXIT, output);
    assert.ok(output.includes(`STUB rstest ${SUITE_ARGS}`), output);
  });
});
