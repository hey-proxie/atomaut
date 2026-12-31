import assert from "node:assert/strict";
import { test } from "node:test";

import { present } from "../../lib/present.ts";
import type { Ticket } from "../../plugins/contracts/tracker-records.types.ts";
import { retry } from "../queue/person-actions/queue-retry.ts";
import { enqueue, find, type Queue, replace } from "../queue/queue-entries-and-outcomes.ts";
import { reviewRound } from "../queue/queue-entries-and-outcomes/resumed-rounds.ts";
import { requeueStarting } from "../queue/queue-readopt.ts";
import { finish, markRunning, markStarting, resumeQueue } from "../queue/queue-transitions.ts";
import { planDone } from "../queue/queue-transitions/plan-done.ts";
import { logOf } from "../queue/run-log.ts";
import { emptyQueue } from "../queue-store/queue.ts";
import { feedbackAfterReplaced, isFallbackLeft, replacedLine, replacedThisStart, requeueFresh, withFallback } from "./fallback-once.ts";

const ticket = (key: string) => ({ key, title: key, description: "", url: `https://linear.app/x/${key}`, branch: key.toLowerCase(), status: "Backlog", statusOrder: 0, team: "NBF", project: null, priority: 0 }) as Ticket;
const PR = { repo: "a11ign/agent-org", url: "https://github.com/a11ign/agent-org/pull/1" };

/** NBF-1 running in `w1`, with NBF-2 queued behind it. */
function running(): Queue {
  const queue = resumeQueue(enqueue(emptyQueue(2), [ticket("NBF-1"), ticket("NBF-2")], { choice: { model: "sonnet", effort: "high" }, now: 0 }));
  return markRunning(markStarting(queue, "NBF-1", { now: 10 }), "NBF-1", { workspace: "w1", pane: "w1:p1" });
}

test("A11-490: a site's fallback is left until it is taken, and taking it twice records it once", () => {
  const entry = { fallbacks: undefined };
  assert.equal(isFallbackLeft(entry, "no-outcome"), true);
  const once = withFallback(entry, "no-outcome");
  assert.deepEqual(once.fallbacks, ["no-outcome"]);
  assert.equal(isFallbackLeft(once, "no-outcome"), false);
  assert.equal(isFallbackLeft(once, "idle-after-resume"), true, "each site has its own");
  assert.equal(withFallback(once, "no-outcome"), once, "taken already: the same entry back");
});

test("A11-490: a fresh agent is the same run queued again at the back, with no session, the site recorded, and the requeue logged as a fallback", () => {
  const live = replace(running(), "NBF-1", (entry) => ({ ...entry, session: "s-old", review: [PR], feedback: "fix the test", rounds: 2 }));
  const fresh = requeueFresh(live, "NBF-1", { site: "standing-block", why: "#1 has stood an hour", at: 900 });
  const entry = present(find(fresh, "NBF-1"), "the queue entry of ticket NBF-1");
  assert.deepEqual([entry.phase, entry.queuedAt, entry.session, entry.workspace], ["queued", 900, undefined, undefined], "no session to resume, and no workspace");
  assert.deepEqual([entry.review, entry.feedback, entry.rounds], [[PR], "fix the test", 2], "the same review round");
  assert.deepEqual(entry.fallbacks, ["standing-block"]);
  assert.deepEqual(entry.freshAgent, { why: "#1 has stood an hour", at: 900 });
  assert.deepEqual(logOf(fresh, "NBF-1").at(-1), { kind: "requeued", why: "fallback", at: 900 });
  const spent = replace(live, "NBF-1", (each) => ({ ...each, fallbacks: ["standing-block"] }));
  assert.equal(requeueFresh(spent, "NBF-1", { site: "standing-block", why: "again", at: 900 }), spent, "a spent site changes nothing");
});

test("A11-490: only the start the board queued with a fresh agent is told of it, in its brief or its planner's feedback", () => {
  const requeued = requeueFresh(running(), "NBF-1", { site: "no-outcome", why: "it stopped without writing an outcome", at: 900 });
  const fresh = present(find(requeued, "NBF-1"), "the requeued entry of ticket NBF-1");
  assert.equal(replacedThisStart(fresh), "it stopped without writing an outcome");
  assert.equal(feedbackAfterReplaced(fresh, "the round's feedback"), `${replacedLine("it stopped without writing an outcome")}\n\nthe round's feedback`);
  const later = { ...fresh, queuedAt: 1000 };
  assert.equal(replacedThisStart(later), undefined, "a later queueing of the same ticket is not told");
  assert.equal(feedbackAfterReplaced(later, "the round's feedback"), "the round's feedback");
  assert.match(replacedLine("why"), /^The agent before you on this run was replaced by the board: why\. Your worktree holds its work; read git status and the run's notes before you go on\.$/);
});

test("A11-490: the board's requeues carry the fallbacks taken, and a person's Retry starts the ticket with none", () => {
  const ended = finish(replace(running(), "NBF-1", (entry) => ({ ...entry, fallbacks: ["no-outcome"], review: [PR] })), "NBF-1", { outcome: { kind: "no-outcome" }, now: 900 });
  const retriedByPerson = retry(ended, "NBF-1", { now: 1000 });
  const personEntry = present(find(retriedByPerson, "NBF-1"), "the entry of NBF-1 after a person's retry");
  assert.equal(personEntry.fallbacks, undefined, "a person's Retry");
  for (const why of ["crash-retry", "network-recovered", "rerouted", "replan"] as const) {
    const retriedByBoard = retry(ended, "NBF-1", { now: 1000, why });
    assert.deepEqual(present(find(retriedByBoard, "NBF-1"), "the entry of NBF-1 after a board retry").fallbacks, ["no-outcome"], why);
  }
  const endedEntry = present(find(ended, "NBF-1"), "the entry of NBF-1 after it ended");
  assert.deepEqual(reviewRound(endedEntry, [PR], 1000).fallbacks, ["no-outcome"], "a review round");
  const planning = replace(running(), "NBF-1", (entry) => ({ ...entry, fallbacks: ["idle-after-resume"] }));
  const planned = planDone(planning, "NBF-1");
  const plannedEntry = present(find(planned, "NBF-1"), "the entry of NBF-1 once planned");
  assert.deepEqual(plannedEntry.fallbacks, ["idle-after-resume"], "the work run queued once the plan is attached");
});

test("A11-490: a fresh agent caught starting by a restart is still the fresh agent at its next start", () => {
  const fresh = requeueFresh(running(), "NBF-1", { site: "no-outcome", why: "it stopped without writing an outcome", at: 900 });
  const starting = markStarting(fresh, "NBF-1", { now: 950 });
  const again = present(find(requeueStarting(starting, "NBF-1", 1000), "NBF-1"), "the entry of NBF-1 requeued while starting");
  assert.deepEqual([again.phase, again.queuedAt, replacedThisStart(again)], ["queued", 1000, "it stopped without writing an outcome"]);
});

test("A11-492: the fresh planner is a site of its own, recorded once", () => {
  const once = withFallback({ fallbacks: ["no-outcome" as const] }, "fresh-planner");
  assert.deepEqual(once.fallbacks, ["no-outcome", "fresh-planner"]);
  assert.equal(isFallbackLeft(once, "fresh-planner"), false);
  assert.equal(withFallback(once, "fresh-planner"), once, "taken already: the same entry back");
});
