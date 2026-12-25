import { test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { compareCodeUnits } from "../lib/code-unit-order.ts";
import { temporaryDirectory } from "../lib/temporary-fixture.ts";
import { secretPatterns, unitOf } from "./journal.ts";
import { compiledPatterns, scanJournal, SecretScan } from "./scan.ts";
import { lineWith, MADE_UP_SECRETS, MORE_SECRET_LINES, ORDINARY_LINES } from "./secrets.test.support.ts";

const patterns = compiledPatterns(secretPatterns());
const matching = (line: string): string[] => patterns.filter(([, regex]) => regex.test(line)).map(([name]) => name);
const LINE_SEPARATOR = "\u{2028}";

test("every secret pattern has a made-up secret, and matches it", () => {
  assert.deepEqual(Object.keys(MADE_UP_SECRETS).toSorted(compareCodeUnits), secretPatterns().map((pattern) => pattern.name).toSorted(compareCodeUnits));
  for (const [name, secret] of Object.entries(MADE_UP_SECRETS)) assert.ok(matching(lineWith(name, secret)).includes(name), name);
  for (const line of MORE_SECRET_LINES) assert.notDeepEqual(matching(line), [], line);
});

test("an ordinary line matches no pattern", () => {
  for (const line of ORDINARY_LINES) assert.deepEqual(matching(line), [], line);
});

test("a scan counts by unit and pattern, and its report never prints the text", () => {
  const scan = new SecretScan(patterns);
  const secret = MADE_UP_SECRETS["github-token"];
  scan.add(JSON.stringify({ _SYSTEMD_USER_UNIT: "a.service", MESSAGE: `pushing with ${secret}` }));
  scan.add(JSON.stringify({ _SYSTEMD_USER_UNIT: "a.service", MESSAGE: [...Buffer.from(`again ${secret}`)] }));
  scan.add(JSON.stringify({ _SYSTEMD_USER_UNIT: "a.service", MESSAGE: "nothing to hide" }));
  const report = scan.report();
  assert.equal(report, "2 of 3 journal lines match a secret pattern and would be dropped.\n  2  a.service  github-token");
  assert.ok(!report.includes(secret));
});

test("a line systemd wrote about a unit is that unit's, not the manager's", () => {
  assert.equal(unitOf({ USER_UNIT: "a.service", _SYSTEMD_UNIT: "user@1000.service" }), "a.service");
  assert.equal(unitOf({ UNIT: "b.service", _SYSTEMD_UNIT: "init.scope" }), "b.service");
  assert.equal(unitOf({ SYSLOG_IDENTIFIER: "kernel" }), "kernel");
  assert.equal(unitOf({}), "unknown");
});

/** `scanJournal` with the programs of `directory` first on `PATH`. */
async function scanWith(directory: string): Promise<SecretScan> {
  const path = replacePath(`${directory}:${process.env.PATH}`);
  try {
    return await scanJournal("-1h");
  } finally {
    process.env.PATH = path;
  }
}

/**
 * Sets `PATH` to `value`, and answers the `PATH` it replaced.
 * @param value the new `PATH`
 */
function replacePath(value: string): string | undefined {
  const previous = process.env.PATH;
  process.env.PATH = value;
  return previous;
}

test("a scan reads a message with a line separator as one line", async () => {
  const directory = temporaryDirectory("scan-lines-");
  const entry = JSON.stringify({ MESSAGE: `made${LINE_SEPARATOR}up` });
  writeFileSync(join(directory, "journalctl"), `#!/bin/sh\nprintf '%s\\n' '${entry}'\n`);
  chmodSync(join(directory, "journalctl"), 0o755);
  const scan = await scanWith(directory);
  assert.match(scan.report(), /^0 of 1 journal lines/);
});
