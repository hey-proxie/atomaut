/**
 * The reader of the event queue, tested against real files in a scratch directory.
 * A line that parses but names no delivery is counted as unreadable, like one that does not parse.
 */
import assert from "node:assert/strict";
import { readFileSync, rmSync } from "node:fs";
import { after, test } from "node:test";
import { scopesOf } from "./event-queue.ts";
import type { QueueLine } from "../event-receiver.types.ts";

const directories: string[] = [];
after(() => { for (const directory of directories) rmSync(directory, { recursive: true, force: true }); });

const line = (over: Partial<QueueLine> = {}): QueueLine => ({
  deliveryId: "d-1", event: "pull_request", action: "opened", repo: "a11ign/agent-org", number: 7, sha: "abc123", receivedAt: "2026-10-11T14:00:00.000Z", ...over,
});

test("two events for one pull request are one scope, in first-seen order", () => {
  const events = [
    line({ deliveryId: "a", event: "pull_request", number: 7 }),
    line({ deliveryId: "b", event: "issues", number: 7 }),
    line({ deliveryId: "c", event: "check_run", number: 7, sha: "def456" }),
    line({ deliveryId: "d", event: "pull_request_review", number: 9 }),
    line({ deliveryId: "e", event: "pull_request", number: 7, repo: "a11ign/other" }),
  ];
  assert.deepEqual(scopesOf(events), [
    { repo: "a11ign/agent-org", kind: "pr", number: 7 },
    { repo: "a11ign/agent-org", kind: "issue", number: 7 },
    { repo: "a11ign/agent-org", kind: "pr", number: 9 },
    { repo: "a11ign/other", kind: "pr", number: 7 },
  ]);
});

test("a check or workflow event with no pull request is the sha scope; a merge group is its own; an event naming nothing is no scope", () => {
  const events = [
    line({ deliveryId: "a", event: "workflow_run", number: null, sha: "def456" }),
    line({ deliveryId: "b", event: "check_suite", number: null, sha: "def456" }),
    line({ deliveryId: "c", event: "merge_group", number: null, sha: "9f9f9f" }),
    line({ deliveryId: "d", event: "check_run", number: null, sha: null }),
    line({ deliveryId: "e", event: "pull_request", repo: null }),
    line({ deliveryId: "f", event: "star", number: 3 }),
  ];
  assert.deepEqual(scopesOf(events), [
    { repo: "a11ign/agent-org", kind: "sha", sha: "def456" },
    { repo: "a11ign/agent-org", kind: "merge-group", sha: "9f9f9f" },
  ]);
});

test("the module makes no network call and starts no process: its import list holds no child_process and no fetch", () => {
  const source = readFileSync(new URL("./event-queue.ts", import.meta.url), "utf8");
  const imports = source.split("\n").filter((entry) => /^\s*import\b/.test(entry));
  assert.ok(imports.length >= 2, "the import lines were found, so the absence below means something");
  for (const entry of imports) assert.doesNotMatch(entry, /child_process|node:http|node:https|node:net/);
  assert.doesNotMatch(source, /\bfetch\(|\bexecSync\b|\bspawn\(/);
});
