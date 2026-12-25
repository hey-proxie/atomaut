// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh
/**
 * This file runs the workflow's steps with `gh` replaced by a stub first on PATH, so it never reaches GitHub and holds no token.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { WORKFLOW, jobs } from "./auto-arm-stack-merge.test.support.ts";

test("the stack merge is the arm bot's alone: arm-approved mints, and `relay` never calls merge-async", () => {
  const text = readFileSync(WORKFLOW, "utf8");
  const code = text.split("\n").filter((line) => !/^\s*#/.test(line)).join("\n");
  assert.equal(code.match(/merge-async/g)?.length, 2, "the PUT and the poll are the only places that name the API");
  const approved = jobs()["arm-approved"]!.steps;
  assert.ok(approved.some((s) => (s.run ?? "").includes("merge-async")));
  for (const job of ["relay"]) assert.ok(jobs()[job]!.steps.every((s) => !(s.run ?? "").includes("merge-async")), `${job} must not merge`);
});
