/** module: the two cases of HEY-595's ticket, rebuilt: the queued ticket starts by itself once the holder's files are read, and not before. */
import assert from "node:assert/strict";
import { test } from "node:test";

import { overlapWait } from "../board-view/file-holds/overlap-hold.ts";
import { nextStarts } from "../queue-store/queue/starts.ts";
import { readReleases, takeReleaseToRead } from "./read.ts";
import { contextOf, FILE, gitHolding, idle, queueOf, REPO, url, waitingOn } from "./release-fixture.test.support.ts";
import type { Case } from "./release-fixture.test.support.types.ts";

const startsOf = (queue: Parameters<typeof nextStarts>[0]) => nextStarts(queue, { load: 0, cores: 4 }).map(({ ticket }) => ticket.key);

const DOCS = `${"d".repeat(40)}`;
const CASES: readonly Case[] = [
  { name: "A11-1116, its documents-only pull request #284 still open", waits: [{ kind: "fleetJob", id: "fj-1" }], state: "open", changed: { "docs/captures.md": DOCS }, held: {} },
  { name: "A11-1116, #284 merged", waits: [{ kind: "fleetJob", id: "fj-1" }], state: "merged", changed: { "docs/captures.md": DOCS }, held: { "docs/captures.md": DOCS } },
  { name: "A11-1122, #283 merged and waiting for box captures", waits: [{ kind: "fleetLease", name: "A11-1122" }], state: "merged", changed: {}, held: {} },
];

for (const { name, waits, state, changed, held } of CASES) {
  test(`HEY-595: ${name}: the waiting ticket starts by itself`, async () => {
    const holder = idle({ ...waitingOn(waits), opened: [{ repo: REPO, url: url(283) }, { repo: REPO, url: url(284) }], pullStates: { [url(283)]: "merged", ...(state === "merged" && { [url(284)]: "merged" }) } });
    const pool = contextOf(queueOf(holder), gitHolding({ changed, held }));
    assert.deepEqual(startsOf(pool.context.store.get()), [], "held before the read");
    const due = takeReleaseToRead(pool.context);
    assert.deepEqual(due.map(({ ticket }) => ticket.key), ["A11-1"]);
    await readReleases(pool.context, due);
    assert.deepEqual(startsOf(pool.context.store.get()), ["A11-2"]);
    assert.equal(pool.context.store.get().entries[1].overlapOverride, undefined, "with no override");
    assert.equal(overlapWait(pool.context.store.get().entries[1], pool.context.store.get().entries), null);
    assert.deepEqual(pool.entry().fileRelease?.released, [FILE]);
  });
}
