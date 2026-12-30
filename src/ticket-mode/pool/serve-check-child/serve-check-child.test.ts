import assert from "node:assert/strict";
import { test } from "node:test";

import type { ExecResult } from "../../../plugins/manifest/dependencies.types.ts";
import { SERVE_CALL_MS, SERVE_CHECK_CHILD_MS, serveCheckAnswerOf } from "./serve-check-child.ts";

const CHECKS = [{ service: "ui", state: "present", port: 9443 }, { service: "terminal", state: "refused", port: null, why: "no name" }];

const printed = (answer: unknown, status: number | null = 0): ExecResult => ({ status, stdout: `${JSON.stringify(answer)}\n`, stderr: "" });
const NO_CHECKS = { failure: "the serve check's child exited 0 and gave no checks", isCut: false };

test("HEY-38: the answer is the child's last line, whatever was printed before it, with whether a call was cut", () => {
  const output = { status: 0, stdout: `noise\n${JSON.stringify({ checks: CHECKS, isCut: false })}\n`, stderr: "" };
  assert.deepEqual(serveCheckAnswerOf(output), { checks: CHECKS, isCut: false });
  assert.deepEqual(serveCheckAnswerOf(printed({ checks: CHECKS, isCut: true })), { checks: CHECKS, isCut: true });
});

test("HEY-38: a child that failed or ran past its bound answers why, and is not a cut", () => {
  assert.deepEqual(serveCheckAnswerOf({ status: 1, stdout: "", stderr: "\ncannot find module\n" }), { failure: "cannot find module", isCut: false });
  assert.deepEqual(serveCheckAnswerOf({ status: null, stdout: "", stderr: "spawn node ETIMEDOUT", spawnError: "spawn node ETIMEDOUT", signal: "SIGTERM" }), { failure: "spawn node ETIMEDOUT", isCut: false });
  assert.deepEqual(serveCheckAnswerOf(printed({ checks: CHECKS }, 1)), { failure: "the serve check's child exited 1 and gave no checks", isCut: false }, "what a child that failed printed is not trusted");
});

test("HEY-38: a child a signal from outside ended is a cut", () => {
  assert.deepEqual(serveCheckAnswerOf({ status: null, stdout: "", stderr: "", signal: "SIGTERM" }), { failure: "the serve check's child was ended by SIGTERM", isCut: true });
});

test("HEY-38: a last line that is not JSON, or not a list of checks, gives no checks", () => {
  const wrong = [null, {}, { checks: {} }, { checks: [null] }, { checks: ["ui"] }, { checks: [{ service: "other", state: "present", port: 1 }] }, { checks: [{ service: "ui", state: "gone", port: 1 }] },
    { checks: [{ service: "ui", state: "present" }] }, { checks: [{ service: "ui", state: "present", port: "9443" }] }, { checks: [{ service: "ui", state: "present", port: 1, why: 2 }] }];
  for (const answer of wrong) assert.deepEqual(serveCheckAnswerOf(printed(answer)), NO_CHECKS, JSON.stringify(answer));
  assert.deepEqual(serveCheckAnswerOf({ status: 0, stdout: "not json", stderr: "" }), NO_CHECKS);
});

test("HEY-38: the child's bound is above what its calls can take", () => {
  assert.ok(SERVE_CHECK_CHILD_MS > 2 * 4 * SERVE_CALL_MS);
});
