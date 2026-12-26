// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the runs and what each version knows are handed in; nothing is read
import { test } from "node:test";
import assert from "node:assert/strict";
import { heldRuns } from "../queue/queue-pins.ts";
import type { Queue } from "../queue/queue-entries-and-outcomes.ts";
import { knownTreeOf } from "../settings/unknown-settings.ts";
import { runKnowledge } from "./run-knowledge.ts";

const KEY = "tickets.providers.reviewer.fallbackEngine";
const BLOCK = "tickets.providers.reviewer";
const OLD = knownTreeOf([`${BLOCK}.provider`]);
const NEW = knownTreeOf([`${BLOCK}.provider`, KEY]);
const held = (run: string, root: string, toolVersion: string | null = null) => ({ run, toolRoot: root, toolVersion });
const trees: Record<string, typeof OLD | null> = { "/t/versions/v1.0.0": OLD, "/t/versions/v2.0.0": NEW, "/t/versions/v0.1.0": null };
const sources = (runs: ReturnType<typeof held>[]) => ({ runs, ownRoot: "/t/versions/v3.0.0/", known: NEW, settingsOf: async (root: string) => trees[root] ?? null });
const entry = (key: string, extra: object) => ({ ticket: { key }, phase: "running", ...extra });

test("names the run on an older version, for the key and for a block that holds it", async () => {
  const runs = sources([held("HEY-1", "/t/versions/v1.0.0"), held("HEY-2", "/t/versions/v2.0.0"), held("HEY-4", "/t/versions/v3.0.0")]);
  const expected = { runsWithoutIt: [{ run: "HEY-1", version: "v1.0.0" }] };
  assert.deepEqual(await runKnowledge(runs, KEY, "claude"), expected);
  assert.deepEqual(await runKnowledge(runs, BLOCK, { provider: "atomic", fallbackEngine: "claude" }), expected);
  assert.deepEqual(await runKnowledge(runs, BLOCK, { provider: "atomic" }), {});
});

test("says nothing with no run, and lists apart the runs whose version cannot be read", async () => {
  assert.deepEqual(await runKnowledge(sources([]), KEY, "claude"), {});
  const unreadRuns = sources([held("HEY-3", "/t/versions/v0.1.0", "v0.1.0")]);
  assert.deepEqual(await runKnowledge(unreadRuns, KEY, "claude"), { runsNotRead: [{ run: "HEY-3", version: "v0.1.0" }] });
});

test("the runs that hold a version: live and parked tickets, the publish run and new-ticket runs, and no run without a folder", () => {
  const queue = { entries: [entry("HEY-1", { toolRoot: "/a", toolVersion: "v1.0.0" }), entry("HEY-2", {}), entry("HEY-5", { phase: "done", workspace: "w", toolRoot: "/b" })],
    publish: { id: "p1", phase: "running", toolRoot: "/c" }, writers: [{ id: "w1", phase: "running", toolRoot: "/d" }] } as unknown as Queue;
  assert.deepEqual(heldRuns(queue).map(({ run, toolRoot }) => [run, toolRoot]), [["HEY-1", "/a"], ["HEY-5", "/b"], ["publish p1", "/c"], ["new ticket w1", "/d"]]);
});
