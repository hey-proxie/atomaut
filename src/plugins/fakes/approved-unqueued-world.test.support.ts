import type { MergedPr, OpenPr } from "../../pulls/approved-unqueued.ts";
import { rows } from "../rows.ts";
import { fakeRow, messagingHost, type FakeRowsWorld } from "./messaging-world.test.support.ts";
import type { FakeRowPull } from "./code-host-rows.ts";

export { forgetActivation } from "./messaging-world.test.support.ts";

const MINUTE = 60_000;
export type DaysWorld = { repo: string; now: number; readingRow: number };

const openPull = ({ number, armed, createdAt }: { number: number; armed: boolean; createdAt: string }): FakeRowPull => ({ number, body: "", headRefName: `agent/pull-${number}`, labels: [], isDraft: false, armed, merged: false, mergedAt: null, createdAt, comments: [] });
const mergedPull = (done: MergedPr, createdAt: string): FakeRowPull => ({ ...openPull({ number: done.number, armed: false, createdAt }), merged: true, mergedAt: done.mergedAt ?? null,
  reviews: (done.reviews ?? []).map((review) => ({ state: String(review.state), submittedAt: String(review.submittedAt) })), queuedAt: (done.queuedAt ?? []).filter((at): at is string => at !== null) });

/** What a case seeds: the comments on the reading's row, the numbers of the pull requests auto-merge is requested on, the merged ones, and the tick's open list. */
export type Seed = { comments?: { id: number; body: string }[]; armed?: number[]; merged?: MergedPr[]; prs?: OpenPr[] };

/**
 * Seeds the tick's pull requests (open, armed or not), the merged ones the p90 is over, and the comments on the reading's row, then returns the world, its `calls` (every operation asked, with its request) and readers over them.
 * @param daysWorld the repository, the clock and the row the daily reading reads
 * @param daysWorld.repo the repository the rows are in
 * @param daysWorld.now the time of the tick, in epoch ms
 * @param daysWorld.readingRow the row of the daily reading
 * @param seed what the case seeds
 * @param seed.comments the comments on the reading's row
 * @param seed.armed the numbers of the pull requests auto-merge is requested on
 * @param seed.merged the merged pull requests
 * @param seed.prs the tick's open pull requests
 */
export function seeded({ repo, now, readingRow }: DaysWorld, { comments = [], armed = [], merged = [], prs = [] }: Seed = {}) {
  const createdAt = new Date(now - 300 * MINUTE).toISOString();
  const { world, calls } = messagingHost(repo, (held: FakeRowsWorld) => {
    Object.assign(held, { now: () => now, nextCommentId: 1000 });
    held.rows.set(readingRow, fakeRow(held, readingRow, { comments: comments.map((comment) => ({ ...comment, createdAt: new Date(now).toISOString() })) }));
    for (const { number } of prs) held.pulls.set(number, openPull({ number, armed: armed.includes(number), createdAt }));
    for (const done of merged) held.pulls.set(done.number, mergedPull(done, createdAt));
  });
  const asked = (operation: string) => calls.filter((call) => call.op === operation).map((call) => call.request);
  const writes = () => calls.filter((call) => call.op === "postRowComment" || call.op === "editComment");
  return { run: answerFakeGh, held: world, calls, asked, writes, comments: () => world.rows.get(readingRow)!.comments };
}

function answerFakeGh(arguments_: string[]): string {
  if (arguments_[0] === "fake-armed-query") return JSON.stringify(rows().armedNodeOf({ repo: arguments_[1], number: Number(arguments_[2]) }));
  throw new Error(`no gh: ${arguments_.join(" ").slice(0, 80)}`);
}
