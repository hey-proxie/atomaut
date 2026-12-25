// @ts-check
import type { ArmedNode, BranchPull, GuardPullRead, OpenPullNode, QueueEntry, QueuePull, QueueSeat } from "../contracts/code-host-rows.ts";
import type { CodeHostRows } from "../contracts/code-host-rows.ts";
import type { FakeRow, FakeRowPull, FakeRowsWorld } from "./code-host-rows.ts";
import { closedUnmerged } from "./pull-closed.ts";

const stateOf = (pull: FakeRowPull): "OPEN" | "MERGED" | "CLOSED" => (pull.merged ? "MERGED" : closedUnmerged(pull) ? "CLOSED" : "OPEN");

const pullOf = (world: FakeRowsWorld, number: number | string): FakeRowPull => {
  const pull = world.pulls.get(Number(number));
  if (pull === undefined) throw new Error(`the fake holds no pull request #${number}`);
  return pull;
};

const pullByHead = (world: FakeRowsWorld, head: string): FakeRowPull | undefined => [...world.pulls.values()].find((pull) => pull.headRefOid === head);

const entryOf = (world: FakeRowsWorld, number: number): QueueEntry | undefined => (world.queue.entries instanceof Error ? undefined : world.queue.entries.find((entry) => entry.pull === number));

/** Whether `value`, a field of the API's answer, is there: GraphQL answers `null` for an absent object, and a hand-made node may leave the field out. */
const isSet = (value: unknown): boolean => value !== undefined && value !== null;

/**
 * This is the code host's own rule, written again here and held to it by the contract suite, since core may not import the plugin that holds the original.
 * @param node the pull request's node, as the API answers it
 */
const armedFromApi = (node: ArmedNode): boolean => (node ? node.merged === true || isSet(node.autoMergeRequest) || isSet(node.mergeQueueEntry) : false);

/**
 * This is the code host's own rule, written again here and held to it by the contract suite, since core may not import the plugin that holds the original.
 * @param node the pull request's node, as the arming rule reads it
 */
const armedReason = (node: ArmedNode): string | null => {
  if (!armedFromApi(node)) return null;
  if (node?.merged === true) return "it is already merged";
  if (isSet(node?.mergeQueueEntry)) return "it is already queued to merge";
  return "auto-merge is already enabled on it";
};

const QUEUE_EVENTS = ["AddedToMergeQueueEvent", "RemovedFromMergeQueueEvent"];

type PullTimeline = { mergeQueueEntry?: unknown; timelineItems?: { nodes?: unknown }; headRefOid?: unknown; holdEvents?: { nodes?: unknown } };

/**
 * This is the code host's own rule, written again here and held to it by the contract suite, since core may not import the plugin that holds the original.
 * @param pr the pull request's timeline and hold events, or null
 */
const queueEjectionOf = (pr: PullTimeline | null) => {
  const nodes: any = pr?.timelineItems?.nodes;
  if (!Array.isArray(nodes)) return null;
  const events: any = pr?.holdEvents?.nodes;
  const ejection = ejectionIn(pr, nodes);
  return Array.isArray(events) && typeof pr?.headRefOid === "string" ? { ...ejection, holdEvents: { head: pr.headRefOid, events } } : ejection;
};

const ejectionIn = (pr: PullTimeline | null, nodes: any[]) => {
  const notEjected = { ejected: false, removedAt: null };
  if (isSet(pr?.mergeQueueEntry)) return notEjected;
  const lastQueueAt = nodes.map((n) => QUEUE_EVENTS.includes(n?.__typename)).lastIndexOf(true);
  const last = nodes[lastQueueAt];
  if (last?.__typename !== "RemovedFromMergeQueueEvent" || last.reason !== "failed_checks") return notEjected;
  return lastQueueAt < nodes.length - 1 ? notEjected : { ejected: true, removedAt: String(last.createdAt ?? "") || null };
};

/**
 * This is the code host's own rule, written again here and held to it by the contract suite, since core may not import the plugin that holds the original.
 * @param row the row, with the rows that block it
 */
const openBlockersOf = (row: { blockedBy?: { nodes?: unknown; totalCount?: unknown } } | null): number[] | null => {
  const nodes = row?.blockedBy?.nodes;
  if (!Array.isArray(nodes)) return null;
  const open = nodes.filter((node) => String(node?.state ?? "OPEN").toUpperCase() === "OPEN").map((node) => Number(node?.number));
  const total = row?.blockedBy?.totalCount;
  if (open.length === 0 && typeof total === "number" && total > nodes.length) return null;
  return open;
};

/**
 * This is the code host's own rule, written again here and held to it by the contract suite, since core may not import the plugin that holds the original.
 * @param state the pull request's or row's state, or null
 */
const settledReason = (state: string | null): string | null => (state === "MERGED" || state === "CLOSED" ? `it is already ${state.toLowerCase()}` : null);

const queuePullOf = (pull: FakeRowPull): QueuePull => ({ number: pull.number, title: pull.title ?? `Pull ${pull.number}`, headRefName: pull.headRefName, mergeable: pull.mergeable ?? "MERGEABLE",
  mergeStateStatus: pull.mergeStateStatus ?? "CLEAN", isDraft: pull.isDraft, statusCheckRollup: pull.rollup ?? [] });

const openPulls = (world: FakeRowsWorld): FakeRowPull[] => [...world.pulls.values()].filter((pull) => stateOf(pull) === "OPEN");

type Armed = Pick<CodeHostRows, "ownRun" | "armedQueryArgs" | "armedFromApi" | "armedReason" | "armedNodeOf" | "armedReasonOf" | "ejectionQueryArgs" | "queueEjectionOf" | "readQueueEjection"
  | "openBlockersOf" | "openBlockersOfRow" | "labelsOfRow" | "readPullComments" | "commentOnPull" | "addLabelsToPull" | "readPullForArming" | "pullStateOf" | "armPullAuto" | "settledReason" | "armMergeOf"
  | "trunkRunsPage" | "readQueueSeat" | "jumpToFront" | "dequeueByHandCommand" | "graphqlPoolOf">;
type Sweep = Pick<CodeHostRows, "openPullRequestsQueryArgs" | "readOpenPullNodes" | "isMergedPull" | "isArmedPull" | "readSweepFacts" | "isCrossRepositoryPull" | "readOutsideArmListed">;
type Guard = Pick<CodeHostRows, "requiredContextsOf" | "checkRunsOfCommit" | "mainTipDateOf" | "behindByOf" | "closingIssuesOf" | "recentClosesPrsOf" | "pullForGuard" | "pullForCiGate" | "pullOutcomeOf"
  | "openPullsOfBranch">;
type Dispatcher = Pick<CodeHostRows, "openPullsForQueue" | "mergeQueuedPull" | "compareWithMain" | "deleteBranchOf">;

/**
 * The operations of arming, the merge guard and the merge queue's dispatcher, over the world.
 * @param world the seeded world the operations read and write
 */
export function mergeOperations(world: FakeRowsWorld): Armed & Sweep & Guard & Dispatcher {
  return { ...armingOperations(world), ...sweepOperations(world), ...guardOperations(world), ...dispatcherOperations(world) };
}

const callOf = (world: FakeRowsWorld) => (line: string): void => { world.calls.push(line); };

/**
 * What arming a pull request asks: its labels, the blockers of the rows it closes, the arm and its read-back, the queue's seat and the jump, and the pool a refused read names.
 * @param world the seeded world the operations read and write
 */
function armingOperations(world: FakeRowsWorld): Armed {
  return {
    ...pullThreadOperations(world),
    ...armedRuleOperations(),
    ...armedStateOperations(world),
    ...openBlockerOperations(world),
    ...pullArmingOperations(world),
    ...armMergeOperation(world),
    ...queueSeatOperations(world),
    ...jumpOperation(world),
  };
}

function armedRuleOperations(): Pick<CodeHostRows, "ownRun" | "armedQueryArgs" | "armedFromApi" | "armedReason" | "ejectionQueryArgs" | "queueEjectionOf" | "openBlockersOf" | "settledReason"> {
  return {
    ownRun: () => { throw new Error("the fake code host has no gh: a test of code that reaches GitHub through the code host's own runner runs against the GitHub plugin"); },
    armedQueryArgs: ({ number, repo }) => ["fake-armed-query", repo, String(number)],
    armedFromApi,
    armedReason,
    ejectionQueryArgs: ({ number, repo }) => ["fake-ejection-query", repo, String(number)],
    queueEjectionOf,
    openBlockersOf,
    settledReason,
  };
}

function armedStateOperations(world: FakeRowsWorld): Pick<CodeHostRows, "armedNodeOf" | "armedReasonOf" | "readQueueEjection"> {
  return {
    armedNodeOf: ({ number }) => armedNodeOf(world, number),
    armedReasonOf: ({ repo, number }) => { callOf(world)(`armedReasonOf ${repo}#${number}`); return armedReason(armedNodeOf(world, number)); },
    readQueueEjection: ({ repo, number }) => {
      callOf(world)(`readQueueEjection ${repo}#${number}`);
      return queueEjectionRead(world, number);
    },
  };
}

function queueEjectionRead(world: FakeRowsWorld, number: number | string): ReturnType<CodeHostRows["readQueueEjection"]> {
  const pull = pullOf(world, number);
  if (pull.ejectionUnread === true) return null;
  const ejectedAt = pull.ejectedAt ?? null;
  const ejected = entryOf(world, pull.number) === undefined && ejectedAt !== null;
  const holdEvents = pull.holdEvents === undefined ? {} : { holdEvents: { head: pull.headRefOid ?? `head-${pull.number}`, events: pull.holdEvents } };
  return { ejected, removedAt: ejected ? ejectedAt : null, ...holdEvents };
}

function openBlockerOperations(world: FakeRowsWorld): Pick<CodeHostRows, "openBlockersOfRow" | "labelsOfRow"> {
  return {
    openBlockersOfRow: ({ repo, number }) => {
      callOf(world)(`openBlockersOfRow ${repo}#${number}`);
      const row = rowOf(world, repo, number);
      if (row.blockedByUnread === true) return null;
      return row.blockedBy.filter((blocker) => (world.rows.get(blocker)?.state ?? "OPEN") === "OPEN");
    },
    labelsOfRow: ({ repo, number }) => { callOf(world)(`labelsOfRow ${repo}#${number}`); return [...rowOf(world, repo, number).labels]; },
  };
}

function pullArmingOperations(world: FakeRowsWorld): Pick<CodeHostRows, "readPullForArming" | "pullStateOf" | "armPullAuto" | "graphqlPoolOf"> {
  return {
    readPullForArming: ({ number }) => {
      const pull = pullOf(world, number);
      return { labels: [...pull.labels], body: pull.body, state: stateOf(pull), author: pull.author ?? null };
    },
    pullStateOf: ({ number }) => stateOf(pullOf(world, number)),
    armPullAuto: armPullAutoOf(world),
    graphqlPoolOf: () => { callOf(world)("graphqlPoolOf"); return world.pool; },
  };
}

function armMergeOperation(world: FakeRowsWorld): Pick<CodeHostRows, "armMergeOf"> {
  return {
    armMergeOf: ({ repo, number }) => {
      try {
        armPullAutoOf(world)({ repo, number });
        return { armed: true, reason: "auto-merge enabled" };
      } catch (cause) {
        return nothingLeftToArm(world, number, cause);
      }
    },
  };
}

function queueSeatOperations(world: FakeRowsWorld): Pick<CodeHostRows, "trunkRunsPage" | "readQueueSeat" | "dequeueByHandCommand"> {
  return {
    trunkRunsPage: ({ page, perPage }) => world.trunkRuns.slice((page - 1) * perPage, page * perPage),
    readQueueSeat: ({ number }) => {
      const pull = pullOf(world, number);
      const entry = entryOf(world, pull.number);
      return { id: `PR_fake_${pull.number}`, headRefOid: pull.headRefOid ?? `head-${pull.number}`, mergeStateStatus: pull.mergeStateStatus ?? "CLEAN",
        mergeQueueEntry: entry === undefined ? null : { position: entry.position, state: entry.state } } satisfies QueueSeat;
    },
    dequeueByHandCommand: (id) => `fake: dequeue ${id} by hand`,
  };
}

function jumpOperation(world: FakeRowsWorld): Pick<CodeHostRows, "jumpToFront"> {
  return {
    jumpToFront: ({ id, headOid }) => {
      callOf(world)(`jumpToFront ${id} ${headOid}`);
      if (world.jumpRefusal !== null) throw new Error(world.jumpRefusal);
      const pull = [...world.pulls.values()].find((candidate) => `PR_fake_${candidate.number}` === id);
      const headMoved = pull === undefined || pull.headRefOid !== headOid && pull.headRefOid !== undefined;
      if (headMoved) throw new Error("the head moved: the jump was refused");
      world.queueAtFront({ state: "QUEUED", enqueuedAt: "2026-01-01T00:00:00Z", position: 1, headSha: headOid, pull: pull.number, pullId: id });
    },
  };
}

/** The answer for an arm that failed with `cause` on a pull request of `world` that is settled or armed already. Rethrows `cause` for any other `number`. */
function nothingLeftToArm(world: FakeRowsWorld, number: number | string, cause: unknown): { armed: false; reason: string } {
  const why = settledReason(stateOf(pullOf(world, number))) ?? armedReason(armedNodeOf(world, number));
  if (why === null) throw cause;
  return { armed: false, reason: `${why} -- nothing was left to arm` };
}

/**
 * The comments and labels of a pull request, which the arming path reads and writes.
 * @param world the seeded world the operations read and write
 */
function pullThreadOperations(world: FakeRowsWorld): Pick<CodeHostRows, "readPullComments" | "commentOnPull" | "addLabelsToPull"> {
  const call = callOf(world);
  return {
    readPullComments: ({ number }) => pullOf(world, number).comments.map((body) => ({ body })),
    commentOnPull: ({ repo, number, body }) => { call(`commentOnPull ${repo}#${number}`); pullOf(world, number).comments.push(body); },
    addLabelsToPull: ({ repo, number, labels }) => {
      call(`addLabelsToPull ${repo}#${number} ${labels.join(",")}`);
      const pull = pullOf(world, number);
      for (const label of labels) if (!pull.labels.includes(label)) pull.labels.push(label);
    },
  };
}

/**
 * The write that requests auto-merge: refused when the pull request says so, refused for a pull request that is not open, and a no-op when the pull request says it does not take.
 * @param world the seeded world the write reads and marks
 */
function armPullAutoOf(world: FakeRowsWorld): CodeHostRows["armPullAuto"] {
  return ({ repo, number }) => {
    callOf(world)(`armPullAuto ${repo}#${number}`);
    const pull = pullOf(world, number);
    const refusal = pull.armRefusal ?? null;
    if (refusal !== null) throw new Error(refusal);
    if (stateOf(pull) !== "OPEN") throw new Error(`GraphQL: Pull request is ${stateOf(pull).toLowerCase()}`);
    if (pull.armTakes !== false) pull.armed = true;
  };
}

/**
 * A row of `repo`: the world's own, or another repository's by `owner/name#number`.
 * @param world the seeded world, which holds the rows
 * @param repo the repository the row is in, as `owner/name`
 * @param number the row's number
 */
function rowOf(world: FakeRowsWorld, repo: string, number: number): FakeRow {
  const row = repo === world.repo ? world.rows.get(number) : world.foreignRows.get(`${repo}#${number}`);
  if (row === undefined) throw new Error(`the fake holds no row ${repo}#${number}`);
  return row;
}

/**
 * The armed rule's node for a pull request: merged, auto-merge requested, or sitting in the queue.
 * @param world the seeded world, which holds the pull requests and the queue
 * @param number the pull request's number
 */
function armedNodeOf(world: FakeRowsWorld, number: number | string): NonNullable<ArmedNode> & { number: number; isDraft: boolean } {
  const pull = pullOf(world, number);
  const entry = entryOf(world, pull.number);
  return { number: pull.number, isDraft: pull.isDraft, merged: pull.merged, autoMergeRequest: pull.armed ? { enabledAt: "2026-01-01T00:00:00Z" } : null, mergeQueueEntry: entry === undefined ? null : { state: entry.state } };
}

/**
 * What the sweep asks: the open pull requests as nodes of the armed rule, the facts of a candidate, whether it merged or is armed, and the outside home's list.
 * @param world the seeded world the reads answer from
 */
function sweepOperations(world: FakeRowsWorld): Sweep {
  return {
    ...sweepReadOperations(world),
    ...sweepFactsOperation(world),
  };
}

function sweepReadOperations(world: FakeRowsWorld): Pick<CodeHostRows, "openPullRequestsQueryArgs" | "readOpenPullNodes" | "isMergedPull" | "isArmedPull" | "isCrossRepositoryPull" | "readOutsideArmListed"> {
  return {
    openPullRequestsQueryArgs: (repo) => ["fake-open-pull-nodes", repo],
    readOpenPullNodes: () => openPulls(world).filter((pull) => (pull.baseRefName ?? "main") === "main").map((pull): OpenPullNode => armedNodeOf(world, pull.number)),
    isMergedPull: ({ number }) => pullOf(world, number).merged,
    isArmedPull: ({ number }) => armedFromApi(armedNodeOf(world, number)),
    isCrossRepositoryPull: ({ number }) => pullOf(world, number).isCrossRepository ?? false,
    readOutsideArmListed: () => openPulls(world).map((pull) => ({ number: pull.number, state: "OPEN", isDraft: pull.isDraft, baseRefName: pull.baseRefName ?? "main", isCrossRepository: pull.isCrossRepository ?? false,
      reviewDecision: pull.reviewDecision ?? "", labels: pull.labels.map((name) => ({ name })) })),
  };
}

function sweepFactsOperation(world: FakeRowsWorld): Pick<CodeHostRows, "readSweepFacts"> {
  return {
    readSweepFacts: ({ repo, number }) => {
      callOf(world)(`readSweepFacts ${repo}#${number}`);
      const pull = pullOf(world, number);
      return { labels: [...pull.labels], author: pull.author ?? "", prBody: pull.body, head: pull.headRefOid ?? `head-${pull.number}`, checkRunCount: pull.checkRuns?.length ?? 0 };
    },
  };
}

/**
 * What the merge guard asks: branch protection, a commit's check runs, the tip of `main`, how far behind it a head is, the rows a pull request closes, the pull request itself, its outcome and a branch's pull request.
 * @param world the seeded world the reads answer from
 */
function guardOperations(world: FakeRowsWorld): Guard {
  return {
    ...guardRecordOperations(world),
    ...guardPullOperations(world),
  };
}

function guardRecordOperations(world: FakeRowsWorld): Pick<CodeHostRows, "requiredContextsOf" | "checkRunsOfCommit" | "mainTipDateOf" | "behindByOf" | "closingIssuesOf" | "openPullsOfBranch"> {
  return {
    requiredContextsOf: () => world.requiredContexts,
    checkRunsOfCommit: ({ sha }) => [...(pullByHead(world, sha)?.checkRuns ?? [])],
    mainTipDateOf: () => world.mainTip,
    behindByOf: ({ head }) => pullByHead(world, head)?.behindBy ?? 0,
    closingIssuesOf: ({ number }) => [...(pullOf(world, number).closes ?? [])],
    openPullsOfBranch: ({ branch }) => openPulls(world).filter((pull) => pull.headRefName === branch)
      .map((pull): BranchPull => ({ number: pull.number, armed: pull.armed, headRefOid: pull.headRefOid ?? `head-${pull.number}`, reviewDecision: pull.reviewDecision === undefined ? null : (pull.reviewDecision ?? "") })),
  };
}

function guardPullOperations(world: FakeRowsWorld): Pick<CodeHostRows, "recentClosesPrsOf" | "pullForGuard" | "pullForCiGate" | "pullOutcomeOf"> {
  return {
    recentClosesPrsOf: () => [...world.pulls.values()].filter((pull) => stateOf(pull) !== "CLOSED").sort((a, b) => b.number - a.number).slice(0, 30)
      .map((pull) => ({ number: pull.number, body: pull.body, resolved: (pull.closes ?? []).map((issue) => issue.number) })),
    pullForGuard: ({ number }) => guardRead(world, number, (state) => state),
    pullForCiGate: ({ number }) => guardRead(world, number, (state) => state.toLowerCase()),
    pullOutcomeOf: ({ number }) => {
      const pull = pullOf(world, number);
      return { state: stateOf(pull), mergedAt: pull.mergedAt, closedAt: pull.closedAt ?? null };
    },
  };
}

/**
 * The pull request as the guard's readiness check reads it, with its state spelled by `spell`: GraphQL's `OPEN`, or the REST pull's `open`.
 * @param world the seeded world, which holds the pull requests
 * @param number the pull request's number
 * @param spell turns the state into the spelling the caller reads
 */
function guardRead(world: FakeRowsWorld, number: number, spell: (state: string) => string): GuardPullRead {
  const pull = pullOf(world, number);
  return { pr: { number: pull.number, state: spell(stateOf(pull)), baseRefName: pull.baseRefName ?? "main", headRefOid: pull.headRefOid ?? `head-${pull.number}`, headRefName: pull.headRefName },
    prLabels: [...pull.labels], body: pull.body, author: pull.author ?? null };
}

/**
 * What the merge queue's dispatcher asks: the open pull requests, the merge, the comparison with `main` and the deletion of a branch.
 * @param world the seeded world the operations read and write
 */
function dispatcherOperations(world: FakeRowsWorld): Dispatcher {
  return {
    ...mergeQueuedPullOperation(world),
    ...queueBranchOperations(world),
  };
}

function mergeQueuedPullOperation(world: FakeRowsWorld): Pick<CodeHostRows, "mergeQueuedPull"> {
  return {
    mergeQueuedPull: ({ number }) => {
      callOf(world)(`mergeQueuedPull #${number}`);
      const pull = pullOf(world, number);
      pull.merged = true;
      pull.mergedAt = new Date(world.now()).toISOString();
      pull.armed = false;
      return `merged #${number}\n`;
    },
  };
}

function queueBranchOperations(world: FakeRowsWorld): Pick<CodeHostRows, "openPullsForQueue" | "compareWithMain" | "deleteBranchOf"> {
  return {
    openPullsForQueue: () => openPulls(world).map(queuePullOf),
    compareWithMain: ({ branch }) => {
      const answer = world.compare.get(branch) ?? { ahead_by: 0, commits: [] };
      if (answer instanceof Error) throw answer;
      return answer;
    },
    deleteBranchOf: ({ branch }) => { callOf(world)(`deleteBranchOf ${branch}`); world.deletedBranches.push(branch); },
  };
}
