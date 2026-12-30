/** The gate's reads of rows: their history, their comments, the facts a wait or a promotion reads, and the listings. */

import type { CodeHostRows } from "../../../contracts/code-host-rows.types.ts";
import type { FakeRowsWorld } from "../../code-host-rows.ts";
import { isClosedUnmerged } from "../../pulls/pull-closed.ts";
import type { ClosedRowsQuery, WorldRead } from "../code-host-gate.types.ts";
import { answer, commentsOfRow, eventsOf, rowIn, rowOf } from "./gate-world.ts";

/**
 * Records the read in the world's calls, then makes it.
 * @param world the world whose calls are recorded
 * @param line the call to record
 * @param read the read to make
 */
const noted = <T>(world: FakeRowsWorld, line: string, read: WorldRead<T>): T => {
  world.calls.push(line);
  return read();
};

/**
 * The reads of rows the gate makes: their history, their comments and the facts a wait or a promotion reads.
 * @param world the world the reads read from
 */
export function rowReads(world: FakeRowsWorld): Pick<CodeHostRows, "unlabeledEventsOf" | "labeledEventTimesOf" | "newestLabellerOf" | "commentActivityOf" | "rowTimelineOf" | "waitRefOf" | "incidentItemOf" | "rowBodyOf" | "rowStateAndNewestComment" | "rowForPromotion" | "issueEventsPage" | "closedPullsPage" | "tagExistsOn" | "newestCommentsOf" | "recentlyClosedRowsOf" | "commentBodiesOfRow" | "openRowsOf" | "labelNamesWithPrefix" | "closedClaimedRowsOf" | "closedRowsCarryingLabels"> {
  return {
    ...labelHistoryReads(world),
    ...timelineReads(world),
    ...rowStateReads(world),
    ...promotionAndWaitReads(world),
    ...incidentItemRead(world),
    ...closedPullAndTagReads(world),
    ...listingReads(world),
    ...closedClaimedAndLabelledReads(world),
  };
}

function labelHistoryReads(world: FakeRowsWorld): Pick<CodeHostRows, "unlabeledEventsOf" | "labeledEventTimesOf" | "newestLabellerOf"> {
  return {
    unlabeledEventsOf: ({ number }) => eventsOf(world, number).filter((event) => event.event === "unlabeled").map((event) => ({ name: event.label, at: event.at })),
    labeledEventTimesOf: ({ number, label }) => noted(world, `labeledEventTimesOf #${number}`, () => eventsOf(world, number).filter((event) => event.event === "labeled" && event.label === label).map((event) => event.at)),
    newestLabellerOf: ({ number, label }) => eventsOf(world, number).findLast((event) => event.event === "labeled" && event.label === label)?.actor ?? null,
  };
}

function timelineReads(world: FakeRowsWorld): Pick<CodeHostRows, "rowTimelineOf" | "commentActivityOf" | "commentBodiesOfRow" | "newestCommentsOf"> {
  return {
    rowTimelineOf: ({ number }) => [
      ...eventsOf(world, number).map((event) => ({ event: event.event as string, label: { name: event.label }, ...(event.actor !== null && { actor: event.actor }), created_at: event.at })),
      ...commentsOfRow(world, number).map((c) => ({ event: "commented", ...(c.author !== undefined && { actor: c.author }), id: c.id, created_at: c.createdAt })),
    ].toSorted((a, b) => a.created_at.localeCompare(b.created_at)),
    commentActivityOf: ({ number }) => commentsOfRow(world, number).map((c) => ({ author: c.author ?? "", at: c.createdAt, body: c.body.slice(0, 200) })),
    commentBodiesOfRow: ({ number }) => rowOf(world, number).comments.map((c) => c.body),
    newestCommentsOf: ({ numbers, last }) => new Map(numbers.filter((n) => world.rows.has(n)).map((n) => [n, rowOf(world, n).comments.slice(-last)
      .map((c) => ({ id: c.id, body: c.body, createdAt: c.createdAt, author: { login: c.author ?? "" } }))])),
  };
}

function rowStateReads(world: FakeRowsWorld): Pick<CodeHostRows, "rowBodyOf" | "rowStateAndNewestComment"> {
  return {
    rowBodyOf: ({ number }) => rowOf(world, number).body,
    rowStateAndNewestComment: ({ number }) => {
      const row = world.rows.get(number);
      if (row === undefined) return null;
      const last = row.comments.at(-1);
      return { state: row.state.toLowerCase(), lastComment: last === undefined ? null : { body: last.body, createdAt: last.createdAt } };
    },
  };
}

function promotionAndWaitReads(world: FakeRowsWorld): Pick<CodeHostRows, "rowForPromotion" | "waitRefOf"> {
  return {
    rowForPromotion: ({ number }) => {
      const row = rowOf(world, number);
      return { labels: [...row.labels], state: row.state, body: row.body, blockedBy: { nodes: row.blockedBy.map((blocker) => ({ number: blocker, state: world.rows.get(blocker)?.state ?? "OPEN" })) } };
    },
    waitRefOf: ({ repo, number }) => {
      world.calls.push(`waitRefOf ${repo}#${number}`);
      return waitRefOf(world, repo, number);
    },
  };
}

/**
 * An item's state as a wait reads it: a row, or a pull request (which carries `merged_at`).
 * @param world the world whose rows and pull requests are read
 * @param repository the repository the item is in
 * @param number the item's number
 */
function waitRefOf(world: FakeRowsWorld, repository: string, number: number): ReturnType<CodeHostRows["waitRefOf"]> {
  const pull = repository === world.repo ? world.pulls.get(number) : world.rules.otherRepos.get(repository)?.get(number);
  if (pull !== undefined) {
    return { state: pull.merged || isClosedUnmerged(pull) ? "closed" : "open", closed_at: pull.mergedAt ?? pull.closedAt ?? null, updated_at: pull.mergedAt ?? pull.createdAt, merged_at: pull.mergedAt, labels: [...pull.labels] };
  }
  const row = rowIn(world, repository, number);
  return { state: row.state === "OPEN" ? "open" : "closed", closed_at: row.closedAt, updated_at: row.closedAt ?? row.createdAt, merged_at: null, labels: [...row.labels] };
}

function incidentItemRead(world: FakeRowsWorld): Pick<CodeHostRows, "incidentItemOf"> {
  return {
    incidentItemOf: ({ ref }) => {
      const [repository, number] = ref.split("#", 2);
      const row = rowIn(world, repository, Number(number));
      return { open: row.state === "OPEN", labels: [...row.labels], body: row.body };
    },
  };
}

function closedPullAndTagReads(world: FakeRowsWorld): Pick<CodeHostRows, "issueEventsPage" | "closedPullsPage" | "tagExistsOn"> {
  return {
    issueEventsPage: ({ page, pageSize }) => answer(world.gate.issueEvents).slice((page - 1) * pageSize, page * pageSize),
    closedPullsPage: ({ repo, page, pageSize }) => {
      world.calls.push(`closedPullsPage ${repo}`);
      return answer(world.gate.closedPullsByRepo?.get(repo) ?? world.gate.closedPulls).slice((page - 1) * pageSize, page * pageSize);
    },
    tagExistsOn: ({ tag }) => world.gate.tags.has(tag),
  };
}

function listingReads(world: FakeRowsWorld): Pick<CodeHostRows, "recentlyClosedRowsOf" | "openRowsOf" | "labelNamesWithPrefix"> {
  return {
    recentlyClosedRowsOf: ({ limit }) => world.gate.recentlyClosed === undefined ? world.rows.values().filter((row) => row.state === "CLOSED" && row.closedAt !== null).toArray()
      .toSorted((a, b) => String(b.closedAt).localeCompare(String(a.closedAt))).slice(0, limit).map((row) => ({ number: row.number, closedAt: row.closedAt, updatedAt: row.closedAt })) : answer(world.gate.recentlyClosed) as ReturnType<CodeHostRows["recentlyClosedRowsOf"]>,
    openRowsOf: ({ limit }) => world.rows.values().filter((row) => row.state === "OPEN").toArray().toSorted((a, b) => b.number - a.number).slice(0, limit).map((row) => ({ number: row.number, title: row.title, body: row.body,
      labels: row.labels.map((name) => ({ name })), blockedBy: { nodes: row.blockedBy.map((number) => ({ number })) }, milestone: null, updatedAt: row.createdAt, createdAt: row.createdAt })),
    labelNamesWithPrefix: ({ prefix }) => (world.gate.labelListNotAList ? null : [...new Set([...world.labelsCreated, ...world.rows.values().flatMap((row) => row.labels)])].filter((name) => name.startsWith(prefix))),
  };
}

function closedClaimedAndLabelledReads(world: FakeRowsWorld): Pick<CodeHostRows, "closedClaimedRowsOf" | "closedRowsCarryingLabels"> {
  return {
    closedClaimedRowsOf: ({ aim, numbers, claimLabel }) => numbers.flatMap((number) => {
      const row = (aim === undefined ? undefined : world.foreignRows.get(`${aim}#${number}`)) ?? world.rows.get(number);
      if (row === undefined || row.state !== "CLOSED" || !row.labels.includes(claimLabel)) return [];
      return { number, labels: row.labels.map((name) => ({ name })), comments: row.comments.map((c) => ({ body: c.body, createdAt: c.createdAt, author: { login: c.author } })),
        closedByPullRequestsReferences: (world.gate.crossReferences.get(number) ?? []).slice(0, 5) };
    }),
    closedRowsCarryingLabels: (arguments_) => closedRowsCarryingLabelsOf(world, arguments_),
  };
}

function closedRowsCarryingLabelsOf(world: FakeRowsWorld, { names, kind }: ClosedRowsQuery): ReturnType<CodeHostRows["closedRowsCarryingLabels"]> {
  const refusal = world.failures.get(`closedRowsCarryingLabels ${kind}`);
  if (refusal !== undefined) throw refusal;
  if (world.gate.closedRowsNotWhole.has(kind)) return null;
  const carrying = (labels: string[]) => world.gate.closedRowsUnfiltered || names.some((name) => labels.includes(name));
  if (kind === "issues") {
    return world.rows.values().filter((row) => row.state === "CLOSED" && carrying(row.labels)).map((row) => ({ number: row.number, title: row.title, state: row.state, labels: row.labels.map((name) => ({ name })) })).toArray();
  }
  return world.pulls.values().filter((pull) => (pull.merged || isClosedUnmerged(pull)) && carrying(pull.labels))
    .map((pull) => ({ number: pull.number, title: pull.title ?? `Pull ${pull.number}`, state: pull.merged ? "MERGED" : "CLOSED", isDraft: pull.isDraft, labels: pull.labels.map((name) => ({ name })) })).toArray();
}
