/** The operations of arming a pull request: its thread, its blockers, the arm and its read-back, the queue's seat and the jump. */

import type { CodeHostRows } from "../../../contracts/code-host-rows.types.ts";
import type { QueueSeat } from "../../../contracts/code-host-rows/record-shapes.types.ts";
import type { FakeRow, FakeRowsWorld } from "../../code-host-rows-world/index.types.ts";
import type { ArmingOperations, NothingLeftToArm } from "../code-host-merge.types.ts";
import { armedFromApi, armedReason, openBlockersOf, queueEjectionOf, settledReason } from "./arming-rules.ts";
import { armedNodeOf, callOf, entryOf, pullOf, stateOf } from "./merge-world.ts";

/**
 * What arming a pull request asks: its labels, the blockers of the rows it closes, the arm and its read-back, the queue's seat and the jump, and the pool a refused read names.
 * @param world the seeded world the operations read and write
 */
export function armingOperations(world: FakeRowsWorld): ArmingOperations {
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
  const isEjected = entryOf(world, pull.number) === undefined && ejectedAt !== null;
  const holdEvents = pull.holdEvents === undefined ? {} : { holdEvents: { head: pull.headRefOid ?? `head-${pull.number}`, events: pull.holdEvents } };
  return { ejected: isEjected, removedAt: isEjected ? ejectedAt : null, ...holdEvents };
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
      } catch (error) {
        return nothingLeftToArm(world, number, error);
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
      const pull = world.pulls.values().find((candidate) => `PR_fake_${candidate.number}` === id);
      const isHeadMoved = pull === undefined || pull.headRefOid !== headOid && pull.headRefOid !== undefined;
      if (isHeadMoved) throw new Error("the head moved: the jump was refused");
      world.queueAtFront({ state: "QUEUED", enqueuedAt: "2026-01-01T00:00:00Z", position: 1, headSha: headOid, pull: pull.number, pullId: id });
    },
  };
}

/** The answer for an arm that failed with `cause` on a pull request of `world` that is settled or armed already. Rethrows `cause` for any other `number`. */
function nothingLeftToArm(world: FakeRowsWorld, number: number | string, cause: unknown): NothingLeftToArm {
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
    if (pull.armRefusal !== undefined) throw new Error(pull.armRefusal);
    if (stateOf(pull) !== "OPEN") throw new Error(`GraphQL: Pull request is ${stateOf(pull).toLowerCase()}`);
    if (pull.armTakes !== false) pull.armed = true;
  };
}

/**
 * A row of `repository`: the world's own, or another repository's by `owner/name#number`.
 * @param world the seeded world, which holds the rows
 * @param repository the repository the row is in, as `owner/name`
 * @param number the row's number
 */
function rowOf(world: FakeRowsWorld, repository: string, number: number): FakeRow {
  const row = repository === world.repo ? world.rows.get(number) : world.foreignRows.get(`${repository}#${number}`);
  if (row === undefined) throw new Error(`the fake holds no row ${repository}#${number}`);
  return row;
}
