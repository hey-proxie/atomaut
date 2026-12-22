/**
 * Split out of `src/packaging/prompt-session.test.ts` so the test file and its support stay within 500 lines (max-lines burndown).
 * Moved: agents, clearThenPrompt, firstMessage, inTempDir, noSettle, queueOf, withStderr, workspaces.
 */
// @ts-check

import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { clearThenPrompt as settlingClearThenPrompt } from "../prompt-session.ts";

export /** #2546: a test that is not ABOUT the clear's five-second settle does not wait it; `wake-clear-settle.test.ts` pins the delay. */
const noSettle = () => {};

export const clearThenPrompt: typeof settlingClearThenPrompt = (run, label, text, options) =>
  settlingClearThenPrompt(run, label, text, { ...options, sleep: noSettle });

export const agents = [{ label: "reviewer", status: "idle" }, { label: "reviewer-2", status: "working" },
  { label: "ceo", status: "done" }, { label: "worker-judge", status: "blocked" }];

export /**
 * Run `body` with stderr captured, and hand back what it wrote.
 *
 * `queueOrLose` reports on stderr by design -- it is a CLI's refusal path -- and a test that let it
 * through would bury the suite's own output in the very messages it is asserting about.
 */
function withStderr<T>(body: () => T): { value: T; err: string } {
  const original = process.stderr.write.bind(process.stderr);
  let err = "";
  (process.stderr as unknown as { write: (s: string) => boolean }).write = (s: string) => {
    err += s; return true;
  };
  try {
    return { value: body(), err };
  } finally {
    (process.stderr as unknown as { write: typeof original }).write = original;
  }
}

export /** A real directory, removed afterwards whatever `body` does. */
function inTempDir(body: (dir: string) => void): void {
  const dir = mkdtempSync(join(tmpdir(), "prompt-session-"));
  try {
    body(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

export /** A queue of `count` orders for `session`, the oldest `oldestHours` old. The 2026-09-23 shape, resized. */
function queueOf(path: string, session: string, count: number, oldestHours: number): void {
  const now = Date.now();
  writeFileSync(path, Array.from({ length: count }, (_unused, index) => JSON.stringify({
    id: `handoff/${session}/${index}`, session, prompt: `report ${index}`,
    queuedAt: now - (oldestHours - (index * oldestHours) / count) * 60 * 60_000,
  })).join("\n") + "\n");
}

export const workspaces = [{ workspace_id: "w3", label: "worker-5" }, { workspace_id: "w1", label: "ceo" },
  { workspace_id: "w7", label: "" }];

export /** What the cleared session was actually typed, as its FIRST (and only) prompt after the clear. */
function firstMessage(label: string, text: string, sender: string | null): string {
  const prompts: string[] = [];
  const run = (args: string[]) => {
    if (args[2] === "agent" && args[3] === "prompt" && args[5] !== "/clear") prompts.push(args[5]);
    return "";
  };
  assert.equal(clearThenPrompt(run, label, text, { sender }), null);
  assert.equal(prompts.length, 1, "the positive control: exactly one prompt reached the session");
  return prompts[0];
}
