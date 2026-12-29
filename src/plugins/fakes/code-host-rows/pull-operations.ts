// @ts-check
/**
 * The fake's operations on pull requests: what it reads of them, what it writes to them, and the arguments of the reads.
 */

import type { CodeHostRows } from "../../contracts/code-host-rows.types.ts";
import type { ApprovalReview } from "../../contracts/code-host-rows/record-shapes.types.ts";
import type { FakeRowPull, FakeRowsWorld } from "../code-host-rows-world/index.types.ts";
import { projected } from "../rows/code-host-rows-windows.ts";

const pullOf = (world: FakeRowsWorld, number: number): FakeRowPull => {
  const pull = world.pulls.get(number);
  if (pull === undefined) throw new Error(`the fake holds no pull request #${number}`);
  return pull;
};

/**
 * The operations on pull requests.
 * @param world the world whose pull requests the operations read and write
 */
export function pullOperations(world: FakeRowsWorld): Pick<CodeHostRows, "openPullFieldsOf" | "readDisarmSeat" | "disableAutoMergeOf" | "briefChairmanOnPull" | "readOpenPullHeads" | "openPullBodiesOf" | "outsideArmListArgs"
  | "readyPullRequest" | "pullRequestFieldsOf" | "conditionalGetArgs" | "pullViewArgs"> {
  return {
    ...pullReadOperations(world),
    ...pullListOperations(world),
    ...pullWriteOperations(world),
    ...pullArgumentOperations(),
  };
}

function pullReadOperations(world: FakeRowsWorld): Pick<CodeHostRows, "openPullFieldsOf" | "readDisarmSeat" | "pullRequestFieldsOf" | "openPullBodiesOf"> {
  return {
    openPullFieldsOf: ({ fields }) => unmergedPulls(world).map((pull) => projected(pull, fields)),
    readDisarmSeat: ({ number }) => {
      const pull = pullOf(world, Number(number));
      return { id: `PR_fake_${pull.number}`, merged: pull.merged, armed: pull.armed, queued: !(Error.isError(world.queue.entries)) && world.queue.entries.some((entry) => entry.pull === pull.number) };
    },
    pullRequestFieldsOf: ({ number, fields }) => (world.pulls.has(Number(number)) ? projected(pullOf(world, Number(number)), fields) : null),
    openPullBodiesOf: () => unmergedPulls(world).map(({ number, body }) => ({ number, body })),
  };
}

function unmergedPulls(world: FakeRowsWorld): FakeRowPull[] {
  return world.pulls.values().filter((pull) => !pull.merged).toArray();
}

function pullListOperations(world: FakeRowsWorld): Pick<CodeHostRows, "readOpenPullHeads"> {
  return {
    readOpenPullHeads: (_repository, _run, limit) => {
      if (world.unreadOpenPulls !== undefined) return { read: false, reason: world.unreadOpenPulls };
      const pulls = unmergedPulls(world);
      if (pulls.length >= limit) return { read: false, reason: `there are ${limit} or more open pull requests, the listing limit` };
      return { read: true, pulls: pulls.map((pull) => ({ number: pull.number, url: `https://github.com/fake/pull/${pull.number}`, headRefName: pull.headRefName, labels: [...pull.labels] })) };
    },
  };
}

function pullWriteOperations(world: FakeRowsWorld): Pick<CodeHostRows, "disableAutoMergeOf" | "briefChairmanOnPull" | "readyPullRequest"> {
  return {
    disableAutoMergeOf: ({ number }) => { pullOf(world, Number(number)).armed = false; },
    briefChairmanOnPull: ({ number, label, body }) => {
      const pull = pullOf(world, number);
      pull.labels.push(label);
      pull.comments.push(body);
    },
    readyPullRequest: ({ number, undo = false }) => { world.calls.push(`readyPullRequest #${number}${undo ? " undo" : ""}`); pullOf(world, number).isDraft = undo; },
  };
}

function pullArgumentOperations(): Pick<CodeHostRows, "outsideArmListArgs" | "conditionalGetArgs" | "pullViewArgs"> {
  return {
    outsideArmListArgs: (repository, limit) => ["fake-open-pulls", repository, String(limit)],
    conditionalGetArgs: (path, etag) => ["fake-get", path, etag ?? ""],
    pullViewArgs: (number, fields) => ["fake-pull-view", String(number), fields],
  };
}

/**
 * The latest opinion of each reviewer, approvals only.
 * @param reviews every review the pull request has, in any order
 */
export function latestApprovals(reviews: ApprovalReview[]): ApprovalReview[] {
  const opinions = reviews.filter((r) => ["APPROVED", "CHANGES_REQUESTED", "DISMISSED"].includes(r.state)).toSorted((a, b) => a.submittedAt.localeCompare(b.submittedAt));
  const latest = new Map<string, ApprovalReview>();
  for (const review of opinions) latest.set(review.reviewer, review);
  return latest.values().filter((r) => r.state === "APPROVED").toArray();
}
