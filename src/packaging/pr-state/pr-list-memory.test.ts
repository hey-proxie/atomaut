/**
 * #993: THE REMEMBERED OPEN-PULL-REQUEST LIST, AS `gate-snapshot-read` READS IT. A damaged file read as an empty list would say there are no open pull requests, so every refusal names its reason.
 */
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";

import { type PrEntry, readPrList } from "../../pulls/pr-state/pr-list-memory.ts";

const REPO = "a11ign/agent-org";
const OTHER = "a11ign/a11y-witness";
const NOW = 2_000_000_000;
const MAX_AGE = 600_000;
const READ_AT = NOW - 60_000;

const directory = mkdtempSync(join(tmpdir(), "pr-list-memory-"));
after(() => rmSync(directory, { recursive: true, force: true }));
const path = join(directory, "memory.json");

const pr = (number: number): PrEntry => ({ number, title: `pull request ${number}`, headRefOid: `sha${number}`, labels: [] });
const REMEMBERED = [pr(30), pr(20), pr(12)];
const remember = (readAtMs: number, repository = REPO): void => writeFileSync(path, `${JSON.stringify({ version: 1, repos: { [repository]: { readAtMs, prs: REMEMBERED } } })}\n`);
const readNow = (maxAgeMs = MAX_AGE) => readPrList({ path, repo: REPO, nowMs: NOW, maxAgeMs });
const refusal = (): string => {
  const read = readNow();
  return read.ok ? "read" : read.reason;
};

test("a remembered list is returned with the instant it was read", () => {
  remember(READ_AT);
  assert.deepEqual(readNow(), { ok: true, readAtMs: READ_AT, prs: REMEMBERED });
});

test("every way the memory cannot be trusted is refused with a reason of its own, never an empty list", () => {
  rmSync(path, { force: true });
  assert.equal(refusal(), "missing", "no file");
  remember(READ_AT, OTHER);
  assert.equal(refusal(), "missing", "another repository's list is not this one's");
  remember(NOW - MAX_AGE - 1);
  assert.equal(refusal(), "too-old");
  assert.equal(readNow(Infinity).ok, true, "POSITIVE CONTROL: the same list with no age limit is read");
  remember(NOW + 1);
  assert.equal(refusal(), "unreadable", "a list from the future has no known age");
});

test("a file cut short at any byte is refused", () => {
  remember(READ_AT);
  const whole = readFileSync(path);
  for (let length = 0; length < whole.length - 1; length += 1) {
    writeFileSync(path, whole.subarray(0, length));
    assert.equal(readNow().ok, false, `prefix of ${length} bytes`);
  }
});
