import assert from "node:assert/strict";
import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { temporaryDirectory } from "../lib/temporary-fixture.ts";
import { changedLines, keepPrevious, stampOf, withoutSecret } from "./keep-previous.ts";
import type { KeepRequest } from "./keep-previous.types.ts";

const WHEN = new Date("2026-10-27T21:15:09.382Z");

function fixture() {
  const directory = temporaryDirectory("keep-previous-354-");
  mkdirSync(directory, { recursive: true });
  const said: string[] = [];
  const keep = (name: string, previous: string | null, { next, mode }: KeepRequest) =>
    keepPrevious(join(directory, name), { previous, next }, { now: () => WHEN, out: (line) => { said.push(line); }, mode });
  const names = () => readdirSync(directory).toSorted((a, b) => a.localeCompare(b));
  return { dir: directory, said, keep, names };
}

test("A11-354: the stamp is the one install-reviewer-bin.sh puts on its copies", () => {
  assert.equal(stampOf(WHEN), "20261027T211509Z");
});

test("A11-354: a differing file is kept beside its replacement with its text and mode, and the changed lines are said", () => {
  const scratch = fixture();
  const kept = scratch.keep("atomaut", "#!/bin/sh\nexec node /old/src/bin.ts \"$@\"\n", { next: "#!/bin/sh\nexec node /new/src/bin.ts \"$@\"\n", mode: 0o755 });
  assert.equal(kept, join(scratch.dir, "atomaut.bak-20261027T211509Z"));
  assert.equal(readFileSync(kept as string, "utf8"), "#!/bin/sh\nexec node /old/src/bin.ts \"$@\"\n");
  assert.equal(statSync(kept as string).mode & 0o777, 0o755, "a kept program is still one");
  assert.deepEqual(scratch.said.slice(0, 2), [`  ${join(scratch.dir, "atomaut")}: - exec node /old/src/bin.ts "$@"`, `  ${join(scratch.dir, "atomaut")}: + exec node /new/src/bin.ts "$@"`]);
  assert.match(scratch.said.at(-1) ?? "", /^kept the previous .*atomaut at .*atomaut\.bak-20261027T211509Z$/);
});

test("A11-354: nothing is kept for a file that held nothing or already holds the new text, and a text already kept is not kept again", () => {
  const scratch = fixture();
  assert.equal(scratch.keep("a", null, { next: "new" }), null, "the file was not there");
  assert.equal(scratch.keep("a", "same", { next: "same" }), null, "the file is current");
  assert.deepEqual([scratch.names(), scratch.said], [[], []], "and nothing was written or said");

  assert.notEqual(scratch.keep("b", "old", { next: "new" }), null);
  writeFileSync(join(scratch.dir, "b"), "old");
  assert.equal(scratch.keep("b", "old", { next: "new" }), null, "the same previous text is already beside it");
  assert.equal(scratch.names().filter((name) => name.startsWith("b.bak-")).length, 1);
  assert.match(scratch.said.at(-1) ?? "", /^kept nothing new beside .*: a copy of the previous text is already there$/);

  assert.notEqual(scratch.keep("b", "older", { next: "new" }), null, "a different previous text is kept");
  const copies = scratch.names().filter((name) => name.startsWith("b.bak-"));
  assert.deepEqual(copies.map((name) => readFileSync(join(scratch.dir, name), "utf8")).toSorted((a, b) => a.localeCompare(b)), ["old", "older"], "in the same second too: the earlier copy is not overwritten");
});

test("A11-354: the lines that differ come in file order, and a long diff is cut and counted", () => {
  assert.deepEqual(changedLines("a\nb\nc\n", "a\nB\nc\nd\n"), ["- b", "+ B", "+ d"], "an unchanged line is not repeated");
  const scratch = fixture();
  const old = Array.from({ length: 100 }, (_, i) => `old ${i}`).join("\n");
  scratch.keep("long", old, { next: "new" });
  assert.ok(scratch.said.length <= 63, "the first 60 changed lines, the count of the rest and the line that says where the copy is");
  assert.ok(scratch.said.some((line) => line.endsWith("(41 more changed lines)")), `the rest is counted: ${scratch.said.join("|")}`);
});

test("A11-354: a kept copy is private unless the caller names a mode, and a value named like a secret is not said in the log", () => {
  const scratch = fixture();
  const kept = scratch.keep("unit.service", "[Service]\nEnvironment=GH_TOKEN=ghp_abc123\nExecStart=/bin/true\n", { next: "[Service]\nExecStart=/bin/true\n" });
  assert.equal(statSync(kept as string).mode & 0o777, 0o600, "owner only");
  assert.equal(readFileSync(kept as string, "utf8").includes("ghp_abc123"), true, "the copy is the file as it was: it is the one place the value is kept");
  assert.ok(scratch.said.some((line) => line.endsWith("- Environment=GH_TOKEN=<not logged>")), scratch.said.join("\n"));
  assert.equal(scratch.said.join("\n").includes("ghp_abc123"), false, "and the log never holds it");
});

test("HEY-590: a line with a secret is said up to the secret, its name kept", () => {
  assert.equal(withoutSecret(["Environment=DB_PW", "D=made-up-value", " X=1"].join("")), "Environment=DB_PWD=<not logged>");
  assert.equal(withoutSecret("ExecStart=/bin/true --env=PWD=/home/x"), "ExecStart=/bin/true --env=PWD=/home/x");
});
