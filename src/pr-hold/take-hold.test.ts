/** Tests of `take-hold.ts`. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";

test("#822's two writes are verified the SAME WAY -- the source proves the marker is read back, not "
  + "trusted to `gh pr edit`'s exit code", () => {
  const source = readFileSync(
    fileURLToPath(new URL("take-hold.ts", import.meta.url)), "utf8");
  const marker = source.slice(source.indexOf("function markForRearm"));
  const body = marker.slice(0, marker.indexOf("\n}"));
  assert.match(body, /prLabels\(pr\.number, pr\.repo\)/,
    "it must ASK the PR what it now carries -- an exit code says the request was accepted");
  assert.match(body, /includes\(REARM_LABEL\)/);
  assert.doesNotMatch(body, /return true;\s*$/,
    "no path may report success without the read");

  assert.match(source, /!markForRearm\(pr\)/,
    "and takeHold must ACT on the answer: an unverified marker is a re-arm that silently will not happen");
  const bodyOf = (name: string) => source.slice(source.indexOf(`function ${name}(`)).split("\n}", 1)[0];
  assert.match(bodyOf("takeHold"), /disarmUnderHold\(/, "takeHold must reach the disarm that says it");
  assert.match(bodyOf("disarmUnderHold"), /could not mark it/,
    "the refusal must say what will happen next -- `pr:release` leaving the PR unarmed is the "
    + "consequence, and a message naming only the failed write does not tell the operator that");
});
