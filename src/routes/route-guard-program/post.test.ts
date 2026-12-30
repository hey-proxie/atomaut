import assert from "node:assert/strict";
import { afterEach, test } from "node:test";

import type { Delivery } from "../../decision-confidence-post.types.ts";
import { TRACKER_EPIC } from "../../decision-confidence-post/decision-confidence-post-program.ts";
import { present } from "../../lib/present.ts";
import { createLedger } from "../../messaging/ledger/ledger.ts";
import { createFakeProvider } from "../../messaging/providers/fake-provider.ts";
import { forgetActivation, substituteCodeHost } from "../../plugins/active.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { fakeRow } from "../../plugins/fakes/code-host-rows.ts";
import type { EpicComment, TrackerDelivery } from "../route-guard.types.ts";
import { postRouteGuard } from "./post.ts";
import { renderRouteGuardPost } from "./reading-text.ts";
import { DAY, FIXTURE, fresh,HOUR, NOW } from "./route-guard.test.support.ts";

afterEach(() => forgetActivation());

/** The delivery's own program, which the test never runs: the comment is posted through the code host's rows. */
const refusedRun = (): string => { throw new Error("the post runs on the code host's rows, not on a program of its own"); };

/**
 * The fake code host holding the epic the post lands on, and the tracker delivery. The delivery's own `run` throws, because the comment is posted through the code host's rows, which the plugin's own tests cover.
 *
 * @param comments the comments the epic already carries
 */
function epicHost(comments: EpicComment[] = []) {
  const host = createFakeCodeHost();
  host.rowsWorld.repo = "a11ign/a11ign";
  host.rowsWorld.rows.set(TRACKER_EPIC, fakeRow(host.rowsWorld, TRACKER_EPIC, { comments: comments.map((comment, i) => ({ id: 9000 + i, ...comment })) }));
  substituteCodeHost(host);
  return { host, epic: present(host.rowsWorld.rows.get(TRACKER_EPIC), "the tracker epic row in the world"), delivery: { via: "tracker", repo: "a11ign/a11ign", run: refusedRun } as TrackerDelivery };
}

test("one post per day on the epic, carrying its own marker; nothing at all without a provider", async () => {
  const text = renderRouteGuardPost(FIXTURE);
  const { epic, delivery } = epicHost();
  const sent = await postRouteGuard({ text, providerDeclared: true, delivery, now: NOW });
  assert.ok(sent.posted && sent.destination === "tracker-comment" && sent.ref === String(epic.comments[0].id), JSON.stringify(sent));
  assert.equal(epic.comments.length, 1, "one comment on the epic");
  const body = epic.comments[0].body;
  assert.ok(body.startsWith("<!-- route-guard-post: 2026-10-10 -->\n"), body);
  assert.ok(body.endsWith(text));
  const again = await postRouteGuard({ text, providerDeclared: true, delivery, now: NOW + HOUR });
  assert.deepEqual(again, { posted: false, why: "already-posted" });
  assert.equal(epic.comments.length, 1, "the day's comment is there, so nothing is posted twice");
  const present = epicHost([{ body: "<!-- route-guard-post: 2026-10-10 -->\nearlier", createdAt: "2026-10-10T06:00:00Z" }]);
  assert.deepEqual(await postRouteGuard({ text, providerDeclared: true, delivery: present.delivery, now: NOW }), { posted: false, why: "already-posted" });
  assert.equal(present.epic.comments.length, 1);
  const none = epicHost();
  assert.deepEqual(await postRouteGuard({ text, providerDeclared: false, delivery: none.delivery, now: NOW }), { posted: false, why: "no-provider" });
  assert.deepEqual(none.epic.comments, []);
  const yesterday = epicHost([{ body: "<!-- route-guard-post: 2026-10-09 -->\nyesterday", createdAt: "2026-10-09T06:00:00Z" }]);
  const yesterdayPost = await postRouteGuard({ text, providerDeclared: true, delivery: yesterday.delivery, now: NOW });
  assert.ok(yesterdayPost.posted, "yesterday's comment is not today's: the next UTC day posts again");
});

test("through the messenger the post is one announcement a day, keyed by the day", async () => {
  const provider_ = createFakeProvider({ capabilities: { destinations: 2 } });
  const delivery: Delivery = { via: "messenger", provider: provider_, ledger: createLedger({ path: fresh("ledger.jsonl"), now: () => NOW }) };
  const text = renderRouteGuardPost(FIXTURE);
  const first = await postRouteGuard({ text, providerDeclared: true, delivery, now: NOW });
  assert.ok(first.posted && first.destination === "channel", JSON.stringify(first));
  assert.equal(first.posted && first.key, "summary:route-guard:2026-10-10");
  assert.deepEqual(await postRouteGuard({ text, providerDeclared: true, delivery, now: NOW + HOUR }), { posted: false, why: "already-posted" });
  assert.equal(provider_.sent.length, 1);
  const next = await postRouteGuard({ text, providerDeclared: true, delivery, now: NOW + DAY });
  assert.ok(next.posted, "the next UTC day posts again");
  assert.equal(provider_.sent.length, 2);
});
