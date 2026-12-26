// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- pure reads of files in a temporary directory
/** HEY-275: what a reviewer that can give no verdict wrote is read only when every part of it is there, and only for the commit under review */
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { temporaryDirectory } from "../../src/lib/temporary-fixture.ts";
import { BLOCKED_FILE, blockedFileIn } from "./blocked-file.ts";
import type { UnusableBlockedRead } from "./blocked-file.types.ts";

const HEAD = "a".repeat(40);
const GOOD = { head: HEAD, fault: "environment", command: "pnpm test", reason: "The sandbox is read-only." };

const readOf = (over: Readonly<Record<string, unknown>>) => blockedFileIn(checkoutWith(JSON.stringify({ ...GOOD, ...over })), HEAD);

/** A checkout whose file holds `text`. */
function checkoutWith(text: string): string {
  const tree = temporaryDirectory("review-blocked-");
  writeFileSync(join(tree, BLOCKED_FILE), text);
  return tree;
}

test("a good file is read with when it was written, for either fault", () => {
  const tree = checkoutWith(JSON.stringify(GOOD));
  utimesSync(join(tree, BLOCKED_FILE), new Date(5_000), new Date(5_000));
  assert.deepEqual(blockedFileIn(tree, HEAD), { fault: "environment", command: "pnpm test", reason: "The sandbox is read-only.", at: 5_000 });
  const other = readOf({ fault: "acceptance" });
  assert.ok(other !== null && "fault" in other && other.fault === "acceptance");
});

test("there is none in a checkout with no file, and one for another commit, or a shortened one, is not this review's", () => {
  assert.equal(blockedFileIn(temporaryDirectory("review-blocked-"), HEAD), null);
  assert.equal(readOf({ head: "b".repeat(40) }), null);
  assert.equal(readOf({ head: HEAD.slice(0, 8) }), null);
});

test("each broken rule is named", () => {
  const broken: [Readonly<Record<string, unknown>>, RegExp][] = [
    [{ head: undefined }, /names no `head`$/], [{ fault: "worker" }, /`fault` that is not `acceptance` or `environment`$/], [{ command: " " }, /names no `command`$/], [{ reason: 7 }, /gives no `reason`$/],
  ];
  for (const [over, why] of broken) {
    const read = readOf(over) as UnusableBlockedRead;
    assert.match(String(read.unusable), why);
  }
});

test("a file that is not a JSON object, is too long, or is no plain file is unusable, and a link is never followed", () => {
  for (const text of ["not json", "[]", "null"]) assert.deepEqual(blockedFileIn(checkoutWith(text), HEAD), { unusable: "review-blocked.json is not a JSON object" });
  assert.deepEqual(readOf({ reason: "r".repeat(70_000) }), { unusable: "review-blocked.json is over 65536 bytes" });
  const linked = temporaryDirectory("review-blocked-");
  const target = join(checkoutWith(JSON.stringify(GOOD)), BLOCKED_FILE);
  symlinkSync(target, join(linked, BLOCKED_FILE));
  const folder = temporaryDirectory("review-blocked-");
  mkdirSync(join(folder, BLOCKED_FILE));
  for (const tree of [linked, folder]) assert.deepEqual(blockedFileIn(tree, HEAD), { unusable: "review-blocked.json is not a plain file" });
});
