/**
 * `packages/agent-org/src/wake.ts` and `prompt-session.ts`, #2771: A REVIEWER INSTANCE ALREADY AWAITING ITS VERDICT
 * IS RE-POINTED ON EVERY PUSH, NOT ONLY WHEN IT IS SPAWNED.
 *
 * `reviewerTarget` prepares a checkout for an order the tick generates, and that order's cause key names the head it was
 * made at, so it is offered once per pull request. `reviewer-2754`'s tree stayed at the first head across two more pushes, and
 * the re-prompt the routing rule prescribes (`prompt:session`) carried prose only. THE CHOICE PINNED HERE: the re-point lives in
 * the DELIVERY to a reviewer instance (`repointedForReviewer`), reached from `targetFor` (the tick) and
 * `promptOrQueue` (a direct prompt), rather than in a cause per head -- a per-head cause would re-order a review the ledger
 * already counts as awaiting, and would still leave the author's own re-prompt as prose.
 *
 * Its own file because the row's Region names it. No real git, no real pane.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { repointedForReviewer } from "../../prompt-session/reviewer-repoint/repointed-order.ts";
import type { LinkedPath } from "./wake-review-recheckout.types.ts";

const REVIEW_ROOT = "/reviews-root";
const PRIMARY = "/primary";
/** A head for pull request `pr` -- a 40-hex string, `gen` being which push it is. */
const headOf = (pr: number, gen = 1) => `${String(gen).padStart(8, "d")}${String(pr).padStart(32, "0")}`;

/**
 * A `git` that keeps the head each tree is at, and the head each pull request is at (`push` moves it).
 * @param given the options
 * @param given.failFetch whether every `git fetch` is refused
 */
function fakeCheckout({ failFetch = false } = {}) {
  const trees = new Map<string, string>();
  const gen = new Map<number, number>();
  const events: string[] = [];
  const git = (_command: string, arguments_: string[]) => {
    const line = arguments_.join(" ");
    events.push(`git ${line}`);
    const pr = Number(/pr-(\d+)/.exec(line)?.[1] ?? 0);
    if (line.includes(" fetch ")) {
      if (failFetch) throw new Error("fatal: couldn't find remote ref\nmore");
      return "";
    }
    if (line.includes("rev-parse --verify")) return `${headOf(pr, gen.get(pr) ?? 1)}\n`;
    if (line.includes("worktree add")) { trees.set(arguments_.at(-2) ?? "", arguments_.at(-1) ?? ""); return ""; }
    if (line.includes(" checkout ")) { trees.set(arguments_[1], arguments_.at(-1) ?? ""); return ""; }
    if (line.endsWith("rev-parse HEAD")) return `${trees.get(arguments_[1])}\n`;
    throw new Error(`unexpected git ${line}`);
  };
  const link = ({ path }: LinkedPath) => { events.push(`link ${path}`); return null; };
  return { trees, events, push: (pr: number) => gen.set(pr, (gen.get(pr) ?? 1) + 1),
    seams: { git, link, exists: (path: string) => trees.has(path), root: REVIEW_ROOT, repoRoot: PRIMARY } };
}

test("#2771 (1d): a refused re-point does NOT swallow the order -- it goes with a warning that the tree may be stale", () => {
  const co = fakeCheckout({ failFetch: true });
  const { prompt } = repointedForReviewer({ session: "reviewer-2754", prompt: "Pushed a fix." }, co.seams);
  assert.match(prompt, /^Pushed a fix\./);
  assert.match(prompt, /YOUR CHECKOUT WAS NOT RE-POINTED .*couldn't find remote ref/);
  assert.match(prompt, /git rev-parse HEAD/);
  assert.deepEqual(co.trees.keys().toArray(), [], "nothing was made");
});
