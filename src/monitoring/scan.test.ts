import assert from "node:assert/strict";
import { test } from "node:test";

import { compareCodeUnits } from "../lib/code-unit-order.ts";
import { secretPatterns, unitOf } from "./journal.ts";
import { compiledPatterns, SecretScan } from "./scan-program.ts";
import { lineWith, MADE_UP_SECRETS, MORE_SECRET_LINES, ORDINARY_LINES } from "./secrets.test.support.ts";

const patterns = compiledPatterns(secretPatterns());

const matching = (line: string): string[] => patterns.filter(([, regex]) => regex.test(line)).map(([name]) => name);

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

test("HEY-598: a scan counts a line too long for a pattern to be run on as one that would be dropped", () => {
  const scan = new SecretScan(patterns);
  scan.add(JSON.stringify({ _SYSTEMD_USER_UNIT: "a.service", MESSAGE: "ex".repeat(8 * 1024 * 1024) }));
  assert.match(scan.report(), /^1 of 1 journal lines match/);
});

test("a line systemd wrote about a unit is that unit's, not the manager's", () => {
  assert.equal(unitOf({ USER_UNIT: "a.service", _SYSTEMD_UNIT: "user@1000.service" }), "a.service");
  assert.equal(unitOf({ UNIT: "b.service", _SYSTEMD_UNIT: "init.scope" }), "b.service");
  assert.equal(unitOf({ SYSLOG_IDENTIFIER: "kernel" }), "kernel");
  assert.equal(unitOf({}), "unknown");
});
